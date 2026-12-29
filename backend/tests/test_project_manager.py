from .test_company_projects import team


def test_project_manager_scope(api, accounts):
    admin, member, owner, viewer = [accounts[k] for k in ("admin", "member", "manager", "viewer")]
    project = team(api, owner, owner["company_id"])
    other = team(api, owner, owner["company_id"])
    path = "/api/projects/" + project["project_id"]
    url = path + "/members"
    headers = member["headers"]

    def assign(actor, target, permission="PROJECT_MANAGER"):
        return api.post(url, headers=actor["headers"], json={"email":target["email"],"permission":permission})

    assert assign(accounts["other_manager"], member).status_code == 404
    assert assign(admin, viewer).status_code == 400
    assert assign(owner, member).status_code == 201
    assert api.get("/api/auth/me",headers=headers).json()["user_role_code"] == "MEMBER"
    assert api.get("/api/users",headers=headers).status_code == 403
    assert api.get("/api/admin/overview",headers=headers).status_code == 403
    data = api.get(path,headers=headers).json()
    assert not data["can_assign_manager"]
    assert data["can_manage"] and data["can_invite"] and data["can_edit"]
    assert api.patch(path,headers=headers,json={"project_title":"Updated"}).status_code == 200
    assert api.patch("/api/projects/"+other["project_id"],headers=headers,json={"project_title":"Denied"}).status_code == 404
    assert api.delete(path,headers=headers).status_code == 403
    assert assign(member, viewer, "VIEWER").status_code == 201
    assert assign(member, member).status_code == 403
    assert assign(member, member, "EDITOR").status_code == 403
    assert api.delete(url+"/"+member["user_id"],headers=owner["headers"]).status_code == 200
    assert assign(admin, member).status_code == 201
    assert assign(owner, member, "EDITOR").status_code == 201
    assert api.patch(path,headers=headers,json={"project_title":"Denied"}).status_code == 403
    assert assign(member,viewer,"VIEWER").status_code == 403


def test_personal_delegation_does_not_grant_sharing(api, accounts):
    project = api.post("/api/projects",headers=accounts["member"]["headers"],json={"project_title":"Personal"}).json()
    path = "/api/projects/" + project["project_id"]
    target = accounts["outsider"]
    grant = api.post(path+"/members",headers=accounts["admin"]["headers"],
                     json={"email":target["email"],"permission":"PROJECT_MANAGER"})
    assert grant.status_code == 201
    data = api.get(path,headers=target["headers"]).json()
    assert data["is_project_manager"] and not data["can_invite"]
    assert api.delete(path,headers=target["headers"]).status_code == 403
    assert api.post(path+"/members",headers=target["headers"],json={"email":accounts["viewer"]["email"]}).status_code == 403
