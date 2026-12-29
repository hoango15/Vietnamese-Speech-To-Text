export interface Capabilities {
  enabled: boolean;
  local_verified: boolean;
  model_ready: boolean;
  message: string;
}

export type Scope = "SUPPORT" | "PROJECT";

export interface Conversation {
  conversation_id: string;
  title: string;
  scope: Scope;
  project_id: string | null;
  updated_at: string;
}

export interface ConversationDetail extends Conversation {
  items: Message[];
}

export interface Message {
  message_id: string;
  role: "user" | "assistant";
  content: string;
  response_type: "ANSWER" | "CLARIFICATION" | "REFUSAL" | "ACTION_PROPOSAL" | "ERROR" | null;
  citations: Citation[];
  cards: Card[];
  resource_bindings: { project_id: string; kind?: string; source_record_id?: string; version?: string }[];
  created_at: string;
  edited?: boolean;
  redacted?: boolean;
  attachment?: { file_name: string; size: number };
}

export interface Citation {
  source_id: string;
  title: string;
  kind: "help" | "transcript" | "ocr" | "minutes";
  quote: string;
  project_id?: string;
  media_file_id?: string | null;
  minutes_id?: string;
  start_ms?: number | null;
  version?: string;
}

export interface Action {
  action_id: string;
  kind: "create_project" | "update_project_metadata" | "soft_delete_project" | "restore_project";
  status: "PENDING" | "SUCCEEDED" | "REJECTED" | "EXPIRED" | "CANCELED";
  project_id: string | null;
  before: Record<string, unknown> | null;
  params: Record<string, unknown>;
  expires_at: string;
  result: { project_id?: string; status_code?: number; detail?: string } | null;
}

export type Card =
  | { kind: "projects"; items: { project_id: string; project_title: string; project_type: string | null;
      project_scope: string; project_status_code: string; deleted_at?: string | null }[];
      sources?: { media_file_id: string; file_name: string; media_kind_code: string; duration_ms: number | null }[];
      jobs?: { job_id: string; job_status_code: string; progress_percent: number; diagnostic?: string }[];
      total: number; page: number; checked_at: string }
  | { kind: "billing"; billing_enabled: boolean; audience: "PERSONAL" | "BUSINESS"; balance: number; free_remaining: number;
      required_points: number; shortfall: number;
      package?: { package_code: string; name: string; amount_vnd: number; points: number; remaining_points?: number } | null;
      files?: { media_file_id: string; file_name: string; duration_ms: number; required_points: number }[];
      assumption?: string; can_pay: boolean; checked_at: string }
  | { kind: "navigation"; page: "projects" | "payments" | "project"; project_id?: string | null; tab?: string | null; label: string }
  | { kind: "action"; action: Action };

export interface Guides {
  chat_free: boolean;
  items: { source_id: string; title: string; steps: string[]; page: "projects" | "project" | "payments"; tab?: string }[];
}
