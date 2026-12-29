from app.core.db import connection


def test_admin_reset_credentials_and_sessions(api, accounts):
    admin = accounts["admin"]
    body = {"current_password": "TestPassword123", "new_password": "NewMemberSecret456"}

    def reset(target, actor=admin, data=body):
        return api.patch("/api/users/" + target["user_id"] + "/password",
                         headers=actor["headers"], json=data)

    assert reset(admin).status_code == 403
    assert reset(accounts["member"], accounts["manager"]).status_code == 403
    assert reset(accounts["manager"], accounts["member"]).status_code == 403
    assert reset(accounts["member"], data={**body, "current_password": "wrong"}).status_code == 400
    assert reset(accounts["member"], data={**body, "new_password": "weak"}).status_code == 422
    with connection() as conn:
        conn.execute("UPDATE app_user SET is_active=false WHERE user_id=%s", (accounts["outsider"]["user_id"],))
    assert reset(accounts["outsider"]).status_code == 409
    for key in ("member", "manager", "viewer"):
        target = accounts[key]
        uid = target["user_id"]
        with connection() as conn:
            conn.execute("INSERT INTO password_reset(user_id,digest) VALUES (%s,'test')", (uid,))
        response = reset(target)
        assert response.status_code == 200, response.text
        assert api.get("/api/auth/me", headers=target["headers"]).status_code == 401
        for password, status in (("TestPassword123", 401), ("NewMemberSecret456", 200)):
            assert api.post("/api/auth/login", json={"email":target["email"], "password":password}).status_code == status
        with connection() as conn:
            assert not conn.execute("SELECT 1 FROM password_reset WHERE user_id=%s", (uid,)).fetchone()
            notice = conn.execute("SELECT * FROM notification WHERE user_id=%s AND mail_due IS NOT NULL", (uid,)).fetchone()
            log = conn.execute("SELECT change_detail FROM audit_log WHERE user_id=%s AND entity_id=%s AND action_name='ADMIN_PASSWORD_RESET'",
                               (admin["user_id"],uid)).fetchone()
            assert notice and log
            for password in body.values():
                assert password not in str(notice) + str(log)
