from fastapi import HTTPException

from ..core.db import one


VISIBLE_GLOSSARY = 'g.organization_id=%s AND (g.company_id IS NULL OR g.company_id=%s)'


def visibility_params(user):
    company_id = None if user['user_role_code'] == 'ADMIN' else user.get('company_id')
    return user['organization_id'], company_id


def visible_glossary(conn, user, glossary_id):
    row = one(conn, f'''SELECT g.* FROM glossary g
        WHERE g.glossary_id=%s AND {VISIBLE_GLOSSARY}''',
        (glossary_id, *visibility_params(user)))
    if not row:
        raise HTTPException(404, 'Không tìm thấy từ điển')
    return row
