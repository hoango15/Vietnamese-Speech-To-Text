ALTER TABLE assistant_message ADD COLUMN edited_content TEXT
    CHECK (edited_content IS NULL OR (role = 'user' AND char_length(edited_content) BETWEEN 1 AND 4000));

CREATE TABLE assistant_attachment (
    message_id UUID PRIMARY KEY REFERENCES assistant_message(message_id) ON DELETE CASCADE,
    file_name TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
    file_bytes BYTEA NOT NULL CHECK (octet_length(file_bytes) BETWEEN 1 AND 5242880)
);

ALTER TABLE assistant_attachment ENABLE ROW LEVEL SECURITY;
CREATE POLICY assistant_attachment_tenant ON assistant_attachment
    USING (EXISTS (SELECT 1 FROM assistant_message m WHERE m.message_id = assistant_attachment.message_id));
GRANT SELECT, INSERT ON assistant_attachment TO role_app_api;
