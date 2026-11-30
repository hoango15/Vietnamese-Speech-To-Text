from uuid import UUID

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from ..core.access import project
from ..core.db import audit, one
from ..projects import (
    ProjectBody, ProjectPatch, check_project_deletion, check_project_restoration,
    create_project, lock_project, lock_project_creation, project_creation_values,
    restore_project, soft_delete_project, update_project,
)


CREATE = 'create_project'
UPDATE = 'update_project_metadata'
DELETE = 'soft_delete_project'
RESTORE = 'restore_project'
MUTATIONS = {
    UPDATE: update_project,
    DELETE: soft_delete_project,
    RESTORE: restore_project,
}
LIFECYCLE_FIELDS = (
    'project_title', 'project_description', 'project_scope', 'project_type',
    'owner_user_id', 'company_id', 'deleted_at',
)


def _conversation(conn, user, conversation_id, lock=False):
    row_lock = 'FOR UPDATE' if lock else ''
    row = one(conn, f"""
        SELECT * FROM assistant_conversation
        WHERE conversation_id=%s AND organization_id=%s AND user_id=%s AND expires_at>clock_timestamp() {row_lock}
    """, (conversation_id, user['organization_id'], user['user_id']))
    if not row:
        raise HTTPException(404, 'Không tìm thấy hội thoại')
    return row


def _check_conversation_project(conn, user, conversation, target, deleted=False):
    if conversation['scope'] == 'PROJECT':
        project_id = conversation['project_id']
        if target and target != project_id:
            raise HTTPException(404, 'Không tìm thấy dự án trong hội thoại này')
        project(conn, user, project_id, deleted=deleted and target == project_id)


def check_session(conn, user, *, lock_user=None):
    if not user.get('session_id'):
        return
    if lock_user:
        # Logout locks the user before revoking tokens. Read the token after any wait.
        conn.execute(f'SELECT user_id FROM app_user WHERE user_id=%s {lock_user}', (user['user_id'],))
    if not one(conn, """
        SELECT 1 FROM refresh_token r JOIN app_user u USING (user_id)
        WHERE r.user_id=%s AND r.refresh_token_id=%s AND u.is_active
            AND r.revoked_at IS NULL AND r.expires_at>clock_timestamp()
    """, (user['user_id'], user['session_id'])):
        raise HTTPException(401, 'Phiên đăng nhập đã bị thu hồi')


def _snapshot(row, fields):
    return jsonable_encoder({field: row[field] for field in fields})


def _title(value):
    if isinstance(value, str):
        return value.strip()
    return value


def _prepare(conn, user, conversation, kind, params):
    try:
        if kind == CREATE:
            if 'project_title' in params:
                params['project_title'] = _title(params['project_title'])
            body = ProjectBody.model_validate(params)
            if not body.project_scope or not body.project_type:
                raise HTTPException(422, 'Hãy chọn phạm vi và loại dự án')
            _check_conversation_project(conn, user, conversation, None)
            _, _, _, company_id = project_creation_values(conn, user, body)
            body = body.model_copy(update={'company_id': company_id})
            return None, body.model_dump(mode='json', exclude_none=True), {}

        if kind not in MUTATIONS:
            raise HTTPException(422, 'Thao tác dự án không được hỗ trợ')
        project_id = UUID(str(params.pop('project_id', None)))
        _check_conversation_project(conn, user, conversation, project_id, deleted=kind == RESTORE)
        row = project(conn, user, project_id, manage=True, deleted=kind == RESTORE)
        if kind == UPDATE:
            if set(params) - {'project_title', 'project_description'}:
                raise HTTPException(422, 'Chỉ có thể đổi tên hoặc mô tả dự án trong chat')
            if 'project_title' in params:
                params['project_title'] = _title(params['project_title'])
            values = ProjectPatch.model_validate(params).model_dump(exclude_none=True)
            if not values:
                raise HTTPException(422, 'Hãy nhập tên hoặc mô tả mới')
            return project_id, values, _snapshot(row, values)
        if params:
            raise HTTPException(422, 'Thao tác chỉ nhận mã dự án')
        if kind == DELETE:
            check_project_deletion(conn, project_id)
        else:
            if row['deleted_at'] is None:
                raise HTTPException(409, 'Dự án chưa bị xóa')
            check_project_restoration(conn, row)
        return project_id, {}, _snapshot(row, LIFECYCLE_FIELDS)
    except (ValidationError, ValueError):
        raise HTTPException(422, 'Thông tin dự án không hợp lệ') from None


def _public(row):
    status = 'EXPIRED' if row['status'] == 'PENDING' and row.get('expired') else row['status']
    return {
        'action_id': row['action_id'],
        'kind': row['kind'],
        'status': status,
        'project_id': row['project_id'],
        'params': row['params'],
        'before': row['snapshot'],
        'expires_at': row['expires_at'],
        'result': row['result'],
    }


def create_proposal(conn, user, conversation, kind, params):
    check_session(conn, user)
    conversation = _conversation(conn, user, conversation['conversation_id'], lock=True)
    project_id, values, snapshot = _prepare(conn, user, conversation, kind, dict(params))
    row = one(conn, """
        INSERT INTO assistant_action (organization_id,user_id,conversation_id,kind,project_id,params,snapshot)
        VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING *
    """, (user['organization_id'], user['user_id'], conversation['conversation_id'], kind,
          project_id, Jsonb(values), Jsonb(snapshot)))
    return _public(row)


def _find_action(conn, user, action_id, lock=False):
    check_session(conn, user)
    params = (action_id, user['organization_id'], user['user_id'])
    sql = """
        SELECT *, expires_at<=clock_timestamp() AS expired FROM assistant_action
        WHERE action_id=%s AND organization_id=%s AND user_id=%s
    """
    row = one(conn, sql, params)
    if not row:
        raise HTTPException(404, 'Không tìm thấy đề xuất')
    conversation = _conversation(conn, user, row['conversation_id'], lock=lock)
    if lock:
        row = one(conn, sql + ' FOR UPDATE', params)
        if not row:
            raise HTTPException(404, 'Không tìm thấy đề xuất')
    return row, conversation


def _check_visibility(conn, user, conversation, row):
    target = row['project_id']
    _check_conversation_project(conn, user, conversation, target, deleted=row['kind'] in (DELETE, RESTORE))
    if target:
        project(conn, user, target, deleted=True)
    elif row['status'] == 'SUCCEEDED':
        project(conn, user, row['result']['project_id'], deleted=True)


def get_action(conn, user, action_id):
    row, conversation = _find_action(conn, user, action_id)
    _check_visibility(conn, user, conversation, row)
    return _public(row)


def _set_status(conn, row, status, request_id=None, result=None):
    updated = one(conn, """
        UPDATE assistant_action SET status=%s,execution_request_id=%s,result=%s
        WHERE action_id=%s RETURNING *
    """, (status, request_id, Jsonb(result) if result is not None else None, row['action_id']))
    return _public(updated)


def _execute(conn, user, row):
    kind, project_id = row['kind'], row['project_id']
    if kind == CREATE:
        return create_project(conn, user, ProjectBody.model_validate(row['params']))['project_id']

    current = project(conn, user, project_id, manage=True, deleted=True)
    if _snapshot(current, row['snapshot']) != row['snapshot'] or (kind == UPDATE and current['deleted_at']):
        raise HTTPException(409, 'Dự án đã thay đổi. Hãy tạo đề xuất mới')
    mutate = MUTATIONS[kind]
    if kind == UPDATE:
        mutate(conn, user, project_id, ProjectPatch.model_validate(row['params']))
    else:
        mutate(conn, user, project_id)
    return project_id


def confirm_action(conn, user, action_id, request_id):
    row, conversation = _find_action(conn, user, action_id, lock=True)
    creating = row['kind'] == CREATE and row['status'] == 'PENDING' and not row['expired']
    if creating:
        lock_project_creation(conn)
    check_session(conn, user, lock_user='FOR UPDATE' if creating else 'FOR SHARE')
    _check_visibility(conn, user, conversation, row)
    if row['status'] != 'PENDING':
        return _public(row)
    if row['project_id'] and not row['expired']:
        lock_project(conn, row['project_id'])
    if one(conn, 'SELECT %s::timestamptz<=clock_timestamp() AS expired', (row['expires_at'],))['expired']:
        return _set_status(conn, row, 'EXPIRED')
    try:
        with conn.transaction():
            project_id = _execute(conn, user, row)
    except HTTPException as error:
        entity, entity_id = ('project', row['project_id']) if row['project_id'] else ('assistant_action', action_id)
        audit(conn, user['user_id'], 'ASSISTANT_ACTION_REJECTED', entity, entity_id,
              {'kind': row['kind'], 'status_code': error.status_code})
        return _set_status(conn, row, 'REJECTED', request_id,
                           {'detail': error.detail, 'status_code': error.status_code})
    return _set_status(conn, row, 'SUCCEEDED', request_id, {'project_id': str(project_id)})


def cancel_action(conn, user, action_id):
    row, conversation = _find_action(conn, user, action_id, lock=True)
    _check_visibility(conn, user, conversation, row)
    if row['status'] != 'PENDING':
        return _public(row)
    return _set_status(conn, row, 'EXPIRED' if row['expired'] else 'CANCELED')
