-- Existing PERSONAL memberships remain private until ADMIN explicitly grants access.
ALTER TABLE project_member ADD COLUMN personal_access_granted BOOLEAN NOT NULL DEFAULT false;
