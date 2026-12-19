# Assistant frontend

The workspace mounts one **Trợ lý Thanh Âm** dock per signed-in user. It is
available only when `/api/assistant/capabilities` returns `enabled: true`.
Missing or disabled assistant APIs leave ordinary workspace navigation usable.
Project pages default to project scope; other pages use general support scope.
Users can switch scope, create/delete conversations and load older history.
Guides remain available when the language model is not ready.

Messages render as text. Project answers can include source quotations,
authorized project/source/job information, billing information and action
proposals. Creating, editing, deleting or restoring a project requires an
explicit action confirmation. The frontend sends the server-issued action ID;
the backend must recheck permissions, expiry and the project snapshot.

Retry keeps the same request ID after a lost response. An uncertain action
offers a status check before another confirmation. **Dừng chờ** aborts the
browser request; the server may still finish it. Closing the dock or changing
scope aborts pending requests. Changed session/project access clears cached
messages, citations and proposals rather than keeping inaccessible data visible.

## Published navigation

Source links retain the project and media identity. Transcript citations use
`tab=transcript&media=<id>&t=<milliseconds>`, OCR uses `tab=ocr&media=<id>`, and
minutes use `tab=minutes&minutes=<version-id>` plus the media ID when known.
A timed minutes citation also retains its minutes version. Unknown-source
transcript/OCR citations and minutes without a known version remain readable
quotations without a guessed destination. Legacy minutes never seek an
unknown source.

Navigation cards/guides support projects and the published project tabs:
`overview`, `content`, `transcript`, `ocr`, `minutes`, `jobs` (`media` aliases
`content`). Payment, export and membership screens are not published by this
change; their navigation links/guides are omitted. Authorized billing data
can still be read without a payment link.

## API contract

All endpoints use the existing authenticated same-origin client and `/api`.
UUID request IDs must remain stable when retrying the same logical request.

| Method and path | Request / response |
| --- | --- |
| `GET /assistant/capabilities` | `{ enabled, local_verified, model_ready, message? }` |
| `GET /assistant/guides` | `{ chat_free, items: [{ source_id, title, steps, page, tab? }] }` |
| `POST /assistant/conversations` | `{ scope: "SUPPORT" or "PROJECT", project_id?, request_id }`; returns conversation |
| `GET /assistant/conversations` | Filter by `scope`, `project_id`, `order=created`; returns `{ items, total, next_cursor? }` |
| `GET /assistant/conversations/{id}` | Conversation detail with `items` messages |
| `DELETE /assistant/conversations/{id}` | Deletes conversation/messages/actions; HTTP 204 |
| `POST /assistant/conversations/{id}/messages` | `{ content, request_id }`; updated conversation detail |
| `GET /assistant/actions/{id}` | Latest action status |
| `POST /assistant/actions/{id}/confirm` | `{ request_id }`; updated action |
| `POST /assistant/actions/{id}/cancel` | Empty body; updated action |

Conversation summaries have `conversation_id`, `title`, `scope`, `project_id`
and `updated_at`. Messages have `message_id`, `role`, `content`, `response_type`,
`citations`, `cards`, `resource_bindings` and `created_at`. Citation `source_id`
is an opaque identifier and may contain chunk suffixes. Messages are ordinary
JSON responses; this frontend does not use token streaming.

History returns 50 items by default. `next_cursor` contains `created_at` and
`conversation_id`; subsequent requests map these to `before_created_at` and
`before_id`, preserving scope and `order=created`. Message content is trimmed
and limited to 4,000 characters. The server rejects unknown request fields.

Actions support `create_project`, `update_project_metadata`,
`soft_delete_project`, `restore_project`. Status is `PENDING`, `SUCCEEDED`,
`REJECTED`, `EXPIRED` or `CANCELED`. HTTP 200 can carry `REJECTED` with an
explanation; the frontend displays that outcome. Access failures 401/403/404
invalidate cached content/actions. Other failures offer bounded recovery.

## Backend prerequisite

The compatible contract comes from the local HKDN backend. Public `back-end`
commit `234f6d5` does not include assistant routes, services, knowledge files,
configuration or database migrations. Publishing this frontend does not make
that backend capable of chatting. Deploy the complete assistant backend,
including migration `015_assistant.sql`, before enabling the dock.

Backend-only configuration examples:

```dotenv
ASSISTANT_ENABLED=true
ASSISTANT_PROVIDER=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=<installed-local-tag>
ASSISTANT_CONTEXT_TOKENS=8192
ASSISTANT_TIMEOUT_SECONDS=120
```

Alternatively use `ASSISTANT_PROVIDER=llamacpp`, `LLAMA_CPP_BASE_URL` and
`LLAMA_CPP_MODEL`. A compatible local model service must already be running.
The backend validates the private/loopback origin, model and context capacity.
Do not put model credentials or provider URLs into the frontend bundle.

## Verification

Run `npm test`, `npm run typecheck` and `npm run build`. Tests exercise real
components, routing, authentication and HTTP client behavior with network
responses substituted at the HTTP boundary. They cover access loss, scope
changes, history pagination, stable retries, explicit action confirmation,
guides, source navigation and disabled/unavailable backend states. They do
not verify a deployed backend or real language-model responses.
