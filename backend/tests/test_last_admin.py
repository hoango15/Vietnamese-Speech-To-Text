def test_last_active_admin_cannot_be_demoted_or_locked(api):
    import uuid,os,psycopg
    from app.core import config
    from app.core.security import hash_password
    org=uuid.uuid4();uid=uuid.uuid4();email=f'only-{uid.hex}@example.com'
    with psycopg.connect(os.environ['TEST_DATABASE_URL']) as c:
        c.execute('INSERT INTO organization(organization_id,organization_name) VALUES (%s,%s)',(org,'Last admin '+org.hex))
        c.execute("INSERT INTO app_user(user_id,organization_id,email,full_name,password_hash,user_role_code) VALUES (%s,%s,%s,'Admin',%s,'ADMIN')",(uid,org,email,hash_password('TestPassword123')))
    previous=config.ORGANIZATION_ID
    try:
        config.ORGANIZATION_ID=str(org)
        login=api.post('/api/auth/login',json={'email':email,'password':'TestPassword123'})
        assert login.status_code==200,login.text
        h={'Authorization':'Bearer '+login.json()['access_token']}
        assert api.patch(f'/api/users/{uid}/role',headers=h,json={'role':'MEMBER'}).status_code==409
        assert api.patch(f'/api/users/{uid}/status',headers=h,json={'is_active':False}).status_code==409
        assert api.get('/api/auth/me',headers=h).json()['is_active'] is True
    finally:config.ORGANIZATION_ID=previous
