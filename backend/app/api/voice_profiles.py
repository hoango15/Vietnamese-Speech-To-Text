"""Register and manage voice samples belonging to one project."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, model_validator

from .auth import StrictBody
from ..core.access import project
from ..core.db import all_rows, audit, connection, one
from ..core.security import current_user
from ..services import diarization
from ..services.voice_profiles import authorize_project, public_profile, stale_registration, validate_sample

router = APIRouter()


class SampleBody(StrictBody):
    display_name: str = Field(min_length=1, max_length=200)
    media_file_id: UUID
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)

    @model_validator(mode='after')
    def sample_range(self):
        if not 5000 <= self.end_ms - self.start_ms <= 30000:
            raise ValueError('Chọn đoạn mẫu dài 5–30 giây.')
        return self


class UpdateBody(StrictBody):
    display_name: str | None = Field(default=None, min_length=1, max_length=200)
    enabled: bool | None = None


def enqueue_profile(profile_id, version):
    from ..worker import register_voice_profile

    try:
        register_voice_profile.apply_async(args=[str(profile_id), version],
                                          task_id=f'voice-{profile_id}-{version}', retry=False)
    except Exception:
        with connection() as conn:
            conn.execute("""UPDATE voice_profile SET status='FAILED',error_message=%s,updated_at=now()
                WHERE voice_profile_id=%s AND registration_version=%s AND status='PENDING'""",
                ('Chưa kết nối được worker. Khởi động worker rồi thử lại.', profile_id, version))


def read_profile(conn, user, project_id, profile_id):
    project(conn, user, project_id)
    row = one(conn, 'SELECT * FROM voice_profile WHERE voice_profile_id=%s AND project_id=%s', (profile_id, project_id))
    if not row:
        raise HTTPException(404, 'Không tìm thấy hồ sơ giọng.')
    return public_profile(row)


@router.get('/projects/{project_id}/voice-profiles')
def list_profiles(project_id: UUID, user=Depends(current_user)):
    with connection() as conn:
        project(conn, user, project_id)
        rows = all_rows(conn, 'SELECT * FROM voice_profile WHERE project_id=%s ORDER BY created_at DESC', (project_id,))
        return {'items': [public_profile(row) for row in rows], 'total': len(rows)}


@router.post('/projects/{project_id}/voice-profiles', status_code=201)
def create_profile(project_id: UUID, body: SampleBody, user=Depends(current_user)):
    with connection() as conn:
        validate_sample(conn, user, project_id, body.media_file_id, body.start_ms, body.end_ms)
        if not diarization.available():
            raise HTTPException(503, 'Model giọng nói chưa sẵn sàng. Khởi động worker rồi thử lại.')
        row = one(conn, """INSERT INTO voice_profile(project_id,media_file_id,display_name,start_ms,end_ms,created_by_user_id)
            VALUES (%s,%s,%s,%s,%s,%s) RETURNING *""",
            (project_id, body.media_file_id, body.display_name, body.start_ms, body.end_ms, user['user_id']))
        audit(conn, user['user_id'], 'REGISTER_VOICE', 'project', project_id)
    enqueue_profile(row['voice_profile_id'], row['registration_version'])
    with connection() as conn:
        return read_profile(conn, user, project_id, row['voice_profile_id'])


@router.patch('/projects/{project_id}/voice-profiles/{profile_id}')
def update_profile(project_id: UUID, profile_id: UUID, body: UpdateBody, user=Depends(current_user)):
    with connection() as conn:
        authorize_project(conn, user, project_id)
        row = one(conn, 'SELECT * FROM voice_profile WHERE voice_profile_id=%s AND project_id=%s FOR UPDATE',
                  (profile_id, project_id))
        if not row:
            raise HTTPException(404, 'Không tìm thấy hồ sơ giọng.')
        name = body.display_name if body.display_name is not None else row['display_name']
        enabled = body.enabled if body.enabled is not None else row['enabled']
        changed = enabled != row['enabled']
        status = 'FAILED' if changed and row['status'] == 'PENDING' else row['status']
        row = one(conn, """UPDATE voice_profile SET display_name=%s,enabled=%s,status=%s,
            error_message=CASE WHEN %s THEN 'Đăng ký mẫu đã dừng. Bật hồ sơ và thử lại khi cần.' ELSE error_message END,
            registration_version=registration_version+%s,updated_at=now()
            WHERE voice_profile_id=%s RETURNING *""", (name, enabled, status, changed and row['status'] == 'PENDING', int(changed), profile_id))
        audit(conn, user['user_id'], 'UPDATE_VOICE', 'project', project_id)
        return public_profile(row)


@router.post('/projects/{project_id}/voice-profiles/{profile_id}/retry')
def retry_profile(project_id: UUID, profile_id: UUID, user=Depends(current_user)):
    with connection() as conn:
        authorize_project(conn, user, project_id)
        row = one(conn, 'SELECT * FROM voice_profile WHERE voice_profile_id=%s AND project_id=%s FOR UPDATE',
                  (profile_id, project_id))
        if not row:
            raise HTTPException(404, 'Không tìm thấy hồ sơ giọng.')
        if not row['enabled'] or (row['status'] != 'FAILED' and not stale_registration(row)):
            raise HTTPException(409, 'Chỉ thử lại hồ sơ đang bật và gặp lỗi.')
        validate_sample(conn, user, project_id, row['media_file_id'], row['start_ms'], row['end_ms'])
        row = one(conn, """UPDATE voice_profile SET status='PENDING',embedding=NULL,error_message=NULL,
            registration_version=registration_version+1,created_by_user_id=%s,updated_at=now()
            WHERE voice_profile_id=%s RETURNING *""", (user['user_id'], profile_id))
    enqueue_profile(profile_id, row['registration_version'])
    with connection() as conn:
        return read_profile(conn, user, project_id, profile_id)
