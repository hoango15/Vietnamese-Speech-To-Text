# Meeting minutes

Open a project, select an original audio/video file, then open **Biên bản**.
The editor supports meeting title, date/time, participants, summary, notes,
topics, decisions and action items. Action items include an optional title,
assignee, due date and status. Missing status/date values remain unknown.
Readers can view versions and follow timestamps; project editors can change
content, save a new version, or generate minutes from the selected source's
current transcript. Generated content must be reviewed before use.

The URL retains `tab=minutes`, `media=<media_file_id>` and, when selected,
`minutes=<minutes_id>`. Saving or generating returns a new immutable version;
the URL updates after the mutation finishes. Changing the source clears the
selected version. History includes legacy records without a known source,
labels them accordingly and disables their timestamp links.

Unsaved changes require confirmation before navigation, regeneration or
history selection. Source changes/deletion and project settings are locked
while a draft exists. Pending mutations lock navigation. Failed mutations
retain the draft for retry; background project/source refresh errors retain
the editor and offer retry while editing is temporarily unavailable.

## API contract

All endpoints use the existing authenticated client under `/api`.

| Endpoint | Response |
| --- | --- |
| `GET /projects/{id}/minutes/latest?media_file_id={source}` | Current transcript's minutes; 404 means no minutes yet |
| `GET /projects/{id}/minutes?media_file_id={source}` | `{ items: Minutes[], total }`, newest versions first |
| `GET /minutes/{id}` | Selected version; an explicit 404 remains an error |
| `POST /projects/{id}/minutes/generate?media_file_id={source}` | New `Minutes`, no request body |
| `PATCH /minutes/{id}` | New `Minutes` ID/version; existing version remains unchanged |
| `GET /system/capabilities` | `llm` controls provider disclosure; `false` permits extractive generation |

PATCH sends the complete editable document, excluding server-owned IDs:

```json
{
  "meeting_title": "Weekly review",
  "meeting_date": null,
  "meeting_time": null,
  "participants": ["Lan"],
  "notes_text": "Confirm the delivery date",
  "summary_text": "Review progress",
  "topics": [{ "topic_title": "Delivery", "topic_summary": "Plan", "source_start_ms": 0 }],
  "decisions": [{ "decision_text": "Review next week", "source_start_ms": 12000 }],
  "action_items": [{
    "item_title": null,
    "item_description": "Prepare the draft",
    "assignee_name": "Lan",
    "due_date": null,
    "action_item_status_code": null,
    "source_start_ms": null
  }]
}
```

Dates use `YYYY-MM-DD`, time uses `HH:mm`, timestamps use milliseconds.
Action statuses are `OPEN`, `IN_PROGRESS`, `DONE`, `CANCELED` or `null`.
Participant names are trimmed and empty lines removed. Backend validation
and authorization remain authoritative. Generation can return 409 if a
transcript is absent or changes during extraction. PATCH has no optimistic
concurrency token and preserves the edited version's original transcript.

## Deployment prerequisite

The contract was checked against `back-end` commit `234f6d5`. That branch
references untracked/missing processing and extraction services, including
`backend/app/services/processors.py`. A fresh deployment of that branch alone
cannot provide generation or capabilities. Deploy a complete compatible
backend before using these actions. This frontend change does not publish
backend files.

## Verification

`npm test`, `npm run typecheck` and `npm run build` validate the frontend.
Minutes tests use real React components/router/client with HTTP responses
substituted at the network boundary. They cover version selection, payloads,
source matching, timestamps, permissions, dirty/busy guards, background
refresh, failed writes and retries. They do not exercise a deployed backend,
speech recognition or an external LLM provider.
