ALTER TABLE project_member
    DROP CONSTRAINT project_member_permission_check,
    ALTER COLUMN permission TYPE varchar(20),
    ADD CONSTRAINT project_member_permission_check CHECK (permission IN ('EDITOR','VIEWER','PROJECT_MANAGER'));
