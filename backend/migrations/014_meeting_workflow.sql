ALTER TABLE minutes
    ADD COLUMN meeting_time TIME,
    ADD COLUMN participants TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN notes_text TEXT NOT NULL DEFAULT '';

ALTER TABLE action_item
    ADD COLUMN item_title VARCHAR(300),
    ALTER COLUMN action_item_status_code DROP NOT NULL,
    ALTER COLUMN action_item_status_code DROP DEFAULT;
