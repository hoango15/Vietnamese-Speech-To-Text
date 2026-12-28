CREATE TABLE user_avatar (
    user_id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    image BYTEA NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 300000),
    FOREIGN KEY (organization_id, user_id)
        REFERENCES app_user (organization_id, user_id) ON DELETE CASCADE
);

ALTER TABLE user_avatar ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_avatar_tenant ON user_avatar
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());
GRANT SELECT, INSERT, UPDATE ON user_avatar TO role_app_api;
