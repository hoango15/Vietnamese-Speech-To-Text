from .test_api import new_project


def test_project_activities_are_scoped_before_limit_and_require_current_membership(api, accounts):
    from app.core.db import connection, audit
    manager = accounts['manager']
    pid = new_project(api, manager)
    other = new_project(api, manager)
    assert api.post(f'/api/projects/{pid}/members', headers=manager['headers'],
                    json={'email': accounts['member']['email'], 'permission': 'VIEWER'}).status_code == 201
    with connection() as conn:
        audit(conn, manager['user_id'], 'TARGET_ACTIVITY', 'project', pid)
        for _ in range(105):
            audit(conn, manager['user_id'], 'OTHER_ACTIVITY', 'project', other)

    response = api.get(f'/api/projects/{pid}/activities', headers=accounts['member']['headers'])
    assert response.status_code == 200, response.text
    rows = response.json()['items']
    assert any(row['action_name'] == 'TARGET_ACTIVITY' for row in rows)
    assert all(row['entity_id'] == pid and row['entity_name'] == 'project' for row in rows)
    assert api.get(f'/api/projects/{pid}/activities', headers=accounts['outsider']['headers']).status_code == 404
    assert api.get(f'/api/projects/{pid}/activities', headers=accounts['other_manager']['headers']).status_code == 404
    assert api.delete(f'/api/projects/{pid}/members/{accounts["member"]["user_id"]}', headers=manager['headers']).status_code == 200
    assert api.get(f'/api/projects/{pid}/activities', headers=accounts['member']['headers']).status_code == 404
    assert api.delete(f'/api/projects/{pid}', headers=manager['headers']).status_code == 200
    assert api.get(f'/api/projects/{pid}/activities', headers=manager['headers']).status_code == 404
