CREATE TABLE assistant_conversation (
    conversation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    user_id UUID NOT NULL,
    creation_request_id UUID,
    scope TEXT NOT NULL CHECK (scope IN ('SUPPORT', 'PROJECT')),
    project_id UUID,
    title TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
    inflight_request_id UUID,
    inflight_until TIMESTAMPTZ,
    UNIQUE (user_id, creation_request_id),
    UNIQUE (organization_id, user_id, conversation_id),
    FOREIGN KEY (organization_id, user_id)
        REFERENCES app_user (organization_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, project_id)
        REFERENCES project (organization_id, project_id) ON DELETE CASCADE,
    CHECK ((scope = 'PROJECT') = (project_id IS NOT NULL)),
    CHECK ((inflight_request_id IS NULL) = (inflight_until IS NULL))
);

CREATE INDEX assistant_conversation_owner_updated_idx
    ON assistant_conversation (organization_id, user_id, updated_at DESC);
CREATE INDEX assistant_conversation_expiry_idx ON assistant_conversation (expires_at);

CREATE TABLE assistant_message (
    message_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES assistant_conversation (conversation_id) ON DELETE CASCADE,
    request_id UUID NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    response_type TEXT CHECK (response_type IN ('ANSWER', 'CLARIFICATION', 'REFUSAL', 'ACTION_PROPOSAL', 'ERROR')),
    citations JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(citations) = 'array'),
    cards JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(cards) = 'array'),
    resource_bindings JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(resource_bindings) = 'array'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (conversation_id, request_id, role),
    CHECK ((role = 'assistant') = (response_type IS NOT NULL))
);

CREATE INDEX assistant_message_timeline_idx ON assistant_message (conversation_id, created_at);

CREATE TABLE assistant_action (
    action_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    user_id UUID NOT NULL,
    conversation_id UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('create_project', 'update_project_metadata', 'soft_delete_project', 'restore_project')),
    project_id UUID,
    params JSONB NOT NULL CHECK (jsonb_typeof(params) = 'object'),
    snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'SUCCEEDED', 'REJECTED', 'EXPIRED', 'CANCELED')),
    result JSONB CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
    execution_request_id UUID,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '5 minutes'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, user_id, conversation_id)
        REFERENCES assistant_conversation (organization_id, user_id, conversation_id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, project_id)
        REFERENCES project (organization_id, project_id) ON DELETE CASCADE,
    CHECK ((kind = 'create_project') = (project_id IS NULL)),
    CHECK ((status IN ('SUCCEEDED', 'REJECTED')) = (result IS NOT NULL AND execution_request_id IS NOT NULL))
);

CREATE INDEX assistant_action_conversation_idx ON assistant_action (organization_id, user_id, conversation_id);

CREATE TABLE assistant_generation_slot (
    slot_id INTEGER PRIMARY KEY DEFAULT 1 CHECK (slot_id = 1),
    lease_id UUID,
    lease_until TIMESTAMPTZ,
    CHECK ((lease_id IS NULL) = (lease_until IS NULL))
);
INSERT INTO assistant_generation_slot DEFAULT VALUES;

ALTER TABLE assistant_conversation ENABLE ROW LEVEL SECURITY;
CREATE POLICY assistant_conversation_tenant ON assistant_conversation
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());

ALTER TABLE assistant_message ENABLE ROW LEVEL SECURITY;
CREATE POLICY assistant_message_tenant ON assistant_message
    USING (EXISTS (SELECT 1 FROM assistant_conversation c WHERE c.conversation_id = assistant_message.conversation_id));

ALTER TABLE assistant_action ENABLE ROW LEVEL SECURITY;
CREATE POLICY assistant_action_tenant ON assistant_action
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON assistant_conversation, assistant_message, assistant_action TO role_app_api;
GRANT SELECT, UPDATE ON assistant_generation_slot TO role_app_api;
