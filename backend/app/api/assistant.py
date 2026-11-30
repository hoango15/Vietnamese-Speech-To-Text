"""Private chat orchestration. Database leases bound inference across API workers."""
import logging
import time
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.encoders import jsonable_encoder
from pydantic import Field, model_validator
from psycopg.types.json import Jsonb

from .auth import StrictBody, current_user
from ..core import config
from ..core.access import project, visible_project_ids
from ..core.db import connection, one, all_rows
from ..services import assistant as service, assistant_actions, local_llm

router = APIRouter(prefix='/assistant', tags=['assistant'])
logger = logging.getLogger(__name__)


class ConversationBody(StrictBody):
    scope: Literal['SUPPORT', 'PROJECT']
    project_id: UUID | None = None
    request_id: UUID

    @model_validator(mode='after')
    def valid_scope(self):
        if (self.scope == 'PROJECT') != (self.project_id is not None):
            raise ValueError('Phạm vi PROJECT yêu cầu dự án; SUPPORT không nhận dự án')
        return self


class MessageBody(StrictBody):
    content: str = Field(min_length=1, max_length=4000)
    request_id: UUID


class ConfirmBody(StrictBody):
    request_id: UUID


def enabled_user(user=Depends(current_user)):
    if not config.ASSISTANT_ENABLED:
        raise HTTPException(503, 'Trợ lý Thanh Âm đang tắt.')
    return user


@router.get('/capabilities')
def capabilities(user=Depends(current_user)):
    if not config.ASSISTANT_ENABLED:
        return {'enabled': False, 'local_verified': False, 'model_ready': False}
    return local_llm.capabilities()


@router.post('/conversations', status_code=201)
def create_conversation(body: ConversationBody, user=Depends(enabled_user)):
    with connection() as conn:
        user = service.active_user(conn, user)
        # Serialize creation retries without holding a lock across inference.
        conn.execute('SELECT user_id FROM app_user WHERE user_id=%s FOR UPDATE', (user['user_id'],))
        existing = one(conn, 'SELECT * FROM assistant_conversation WHERE user_id=%s AND creation_request_id=%s',
                       (user['user_id'], body.request_id))
        if existing:
            if existing['scope'] != body.scope or existing['project_id'] != body.project_id:
                raise HTTPException(409, 'Mã yêu cầu đã được dùng cho phạm vi khác.')
            return service.detail(conn, user, existing['conversation_id'])
        title = 'Hỗ trợ hệ thống'
        if body.project_id:
            title = project(conn, user, body.project_id, deleted=True)['project_title']
        row = one(conn, '''INSERT INTO assistant_conversation
            (organization_id,user_id,scope,project_id,title,creation_request_id)
            VALUES (%s,%s,%s,%s,%s,%s) RETURNING conversation_id''',
            (user['organization_id'], user['user_id'], body.scope, body.project_id, title, body.request_id))
        return service.detail(conn, user, row['conversation_id'])


@router.get('/conversations')
def list_conversations(scope: Literal['SUPPORT', 'PROJECT'] | None = None, project_id: UUID | None = None,
                       page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=100), user=Depends(enabled_user)):
    with connection() as conn:
        user = service.active_user(conn, user)
        visible = visible_project_ids(conn, user, deleted=True)
        where = '''organization_id=%s AND user_id=%s AND expires_at>now()
            AND (project_id IS NULL OR project_id=ANY(%s::uuid[]))
            AND (%s::text IS NULL OR scope=%s) AND (%s::uuid IS NULL OR project_id=%s)'''
        params = (user['organization_id'], user['user_id'], visible, scope, scope, project_id, project_id)
        total = one(conn, 'SELECT count(*) AS total FROM assistant_conversation WHERE ' + where, params)['total']
        items = all_rows(conn, '''SELECT conversation_id,scope,project_id,title,created_at,updated_at,expires_at
            FROM assistant_conversation WHERE ''' + where + ' ORDER BY updated_at DESC LIMIT %s OFFSET %s',
            params + (page_size, (page - 1) * page_size))
        return {'items': items, 'total': total}


@router.get('/conversations/{cid}')
def get_conversation(cid: UUID, user=Depends(enabled_user)):
    with connection() as conn:
        return service.detail(conn, service.active_user(conn, user), cid)


@router.delete('/conversations/{cid}', status_code=204)
def delete_conversation(cid: UUID, user=Depends(enabled_user)):
    with connection() as conn:
        user = service.active_user(conn, user)
        service.conversation(conn, user, cid, lock=True)
        conn.execute('DELETE FROM assistant_conversation WHERE conversation_id=%s', (cid,))
    return Response(status_code=204)


def existing_turn(conn, user, cid, body):
    previous = one(conn, "SELECT content FROM assistant_message WHERE conversation_id=%s AND request_id=%s AND role='user'",
                   (cid, body.request_id))
    if previous:
        if previous['content'] != body.content:
            raise HTTPException(409, 'Mã yêu cầu đã được dùng cho nội dung khác.')
        return service.detail(conn, user, cid)


def save_turn(conn, user, cid, body, lease, answer):
    conv = service.conversation(conn, user, cid, lock=True)
    assistant_actions.check_session(conn, user, lock_user='FOR SHARE')
    slot = one(conn, 'SELECT lease_id,lease_until>clock_timestamp() AS valid FROM assistant_generation_slot')
    if conv['inflight_request_id'] != body.request_id or slot['lease_id'] != lease or not slot['valid']:
        raise HTTPException(409, 'Lượt trả lời đã hết hạn. Hãy thử lại.')
    if not all(service.binding_valid(conn, user, binding) for binding in answer['resource_bindings']):
        raise HTTPException(404, 'Nguồn không còn khả dụng. Hãy mở lại dự án.')
    answer = jsonable_encoder(answer)
    conn.execute('''INSERT INTO assistant_message(conversation_id,request_id,role,content,resource_bindings,created_at)
        VALUES (%s,%s,'user',%s,%s,clock_timestamp())''', (cid, body.request_id, body.content, Jsonb(answer['resource_bindings'])))
    conn.execute('''INSERT INTO assistant_message(conversation_id,request_id,role,content,response_type,citations,cards,resource_bindings,created_at)
        VALUES (%s,%s,'assistant',%s,%s,%s,%s,%s,clock_timestamp())''', (cid, body.request_id, answer['content'], answer['response_type'],
        Jsonb(answer['citations']), Jsonb(answer['cards']), Jsonb(answer['resource_bindings'])))
    conn.execute('UPDATE assistant_conversation SET updated_at=clock_timestamp() WHERE conversation_id=%s', (cid,))
    return service.detail(conn, user, cid)


@router.post('/conversations/{cid}/messages')
def send_message(cid: UUID, body: MessageBody, user=Depends(enabled_user)):
    if not body.content.strip():
        raise HTTPException(422, 'Hãy nhập nội dung câu hỏi.')
    lease = uuid4()
    seconds = min(120, max(1, config.ASSISTANT_TIMEOUT_SECONDS))
    started = time.monotonic()
    with connection() as conn:
        user = service.active_user(conn, user)
        conv = service.conversation(conn, user, cid, lock=True)
        previous = existing_turn(conn, user, cid, body)
        if previous:
            return previous
        if conv['inflight_until'] and one(conn, 'SELECT %s>clock_timestamp() AS busy', (conv['inflight_until'],))['busy']:
            raise HTTPException(409, 'Hội thoại đang xử lý một câu hỏi. Hãy chờ rồi thử lại.')
        recent = one(conn, '''SELECT count(*) AS total FROM assistant_message m JOIN assistant_conversation c USING(conversation_id)
            WHERE c.user_id=%s AND m.role='user' AND m.created_at>now()-interval '1 minute' ''', (user['user_id'],))['total']
        if recent >= 10:
            raise HTTPException(429, 'Bạn gửi quá nhiều câu hỏi. Hãy thử lại sau một phút.')
        slot = one(conn, '''UPDATE assistant_generation_slot SET lease_id=%s,
            lease_until=clock_timestamp()+(%s*interval '1 second')
            WHERE lease_until IS NULL OR lease_until<clock_timestamp() RETURNING slot_id''', (lease, seconds + 5))
        if not slot:
            raise HTTPException(429, 'Mô hình đang bận. Hãy thử lại sau ít phút.')
        conn.execute('''UPDATE assistant_conversation SET inflight_request_id=%s,
            inflight_until=clock_timestamp()+(%s*interval '1 second') WHERE conversation_id=%s''', (body.request_id, seconds + 5, cid))
        recent_messages = all_rows(conn, '''SELECT role,content,resource_bindings FROM assistant_message
            WHERE conversation_id=%s ORDER BY created_at DESC,message_id DESC LIMIT 10''', (cid,))
        history = prompt_history(conn, user, recent_messages)
    token = local_llm.deadline.set(started + seconds)
    try:
        intent = service.classify(body.content, conv, history)
        with connection() as conn:
            user = service.active_user(conn, user)
            conv = service.conversation(conn, user, cid, lock=True)
            answer, sources = service.resolve(conn, user, conv, intent, body.content)
            if answer is not None:
                result = save_turn(conn, user, cid, body, lease, answer)
            else:
                history = prompt_history(conn, user, recent_messages)
        if answer is None:
            try:
                answer = service.answer_sources(intent.question or body.content, sources, conv['project_id'], history)
            except HTTPException:
                # A revoked project must not be obscured by a model/schema failure.
                with connection() as conn:
                    current = service.active_user(conn, user)
                    service.conversation(conn, current, cid)
                raise
            with connection() as conn:
                user = service.active_user(conn, user)
                result = save_turn(conn, user, cid, body, lease, answer)
        logger.info('assistant_turn outcome=%s duration_ms=%d', answer['response_type'], int((time.monotonic() - started) * 1000))
        return result
    finally:
        local_llm.deadline.reset(token)
        with connection() as conn:
            conn.execute('''UPDATE assistant_conversation SET inflight_request_id=NULL,inflight_until=NULL
                WHERE conversation_id=%s AND inflight_request_id=%s
                AND EXISTS(SELECT 1 FROM assistant_generation_slot WHERE lease_id=%s)''', (cid, body.request_id, lease))
            conn.execute('UPDATE assistant_generation_slot SET lease_id=NULL,lease_until=NULL WHERE lease_id=%s', (lease,))


def prompt_history(conn, user, rows):
    return [{'role': row['role'], 'content': row['content'][:1000]} for row in reversed(rows)
            if all(service.binding_valid(conn, user, binding) for binding in row['resource_bindings'])]


@router.get('/actions/{aid}')
def get_action(aid: UUID, user=Depends(enabled_user)):
    with connection() as conn:
        return assistant_actions.get_action(conn, service.active_user(conn, user), aid)


@router.post('/actions/{aid}/confirm')
def confirm_action(aid: UUID, body: ConfirmBody, user=Depends(enabled_user)):
    with connection() as conn:
        return assistant_actions.confirm_action(conn, service.active_user(conn, user), aid, body.request_id)


@router.post('/actions/{aid}/cancel')
def cancel_action(aid: UUID, user=Depends(enabled_user)):
    with connection() as conn:
        return assistant_actions.cancel_action(conn, service.active_user(conn, user), aid)
