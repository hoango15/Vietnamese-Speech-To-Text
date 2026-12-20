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

## Topic cards and source evidence

The project minutes editor uses the same topic cards as historical job results. Readers can search titles/content without Vietnamese accents, expand/collapse topics and follow source timestamps. Editors can add, edit, split after the first summary line, merge with the next topic or delete a topic. These changes belong to the current draft and become a new version only after **Lưu biên bản**. Metadata, decisions, action items and notes remain intact when topics change.

**Tạo lại chủ đề** requests a preview for the transcript of the selected minutes version. Choose Vietnamese (default) or **Giữ tiếng gốc**. Review the proposed topics, speaker labels and original evidence, then select **Áp dụng chủ đề** or **Giữ bản hiện tại**. Applying replaces only draft topics; discarding keeps the previous draft. Preview requests never automatically save a document. Source links are available only for known sources and valid timestamps. Evidence is transient: it appears in the preview/draft, while PATCH persists only title, summary and source start time.

Pending preview work participates in the existing project busy lock: source/tab navigation, saves, regeneration and history selection wait until it completes. Unapplied previews clear when another minutes version opens. Closing the editor, changing document context or losing edit permission cancels the preview and ignores late results. Empty or malformed previews show an error and retain the current document. A failed preview can be retried without losing metadata or draft changes.

Save and generation requests are also scoped to the current project/source/version and canceled when that editor closes or changes document. Already pending document writes survive temporary background refresh locks, which can briefly disable editing. Canceling a client request does not prove the server canceled its write; inspect history before repeating a write after a lost connection.

**Tải Word** downloads the selected stored minutes version. Save draft edits first when the download should include those changes. Library links and historical job results retain their own selected document/version.

## API contract

All endpoints use the existing authenticated client under `/api`.

| Endpoint | Response |
| --- | --- |
| `GET /projects/{id}/minutes/latest?media_file_id={source}` | Current transcript's minutes; 404 means no minutes yet |
| `GET /projects/{id}/minutes?media_file_id={source}` | `{ items: Minutes[], total }`, newest versions first |
| `GET /minutes/{id}` | Selected version; an explicit 404 remains an error |
| `POST /projects/{id}/minutes/generate?media_file_id={source}` | New `Minutes`, no request body |
| `PATCH /minutes/{id}` | New `Minutes` ID/version; existing version remains unchanged |
| `POST /minutes/{id}/topics/preview` | `{ topics, used_ai }` from the selected transcript; no request body. Optional `?language=original`; default `vi`. Requires write permission. |
| `GET /minutes/{id}/download` | DOCX of the selected stored minutes version. |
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

The API routes above were checked against the fetched `back-end` head `c02e1f4`. Deploy a complete compatible backend, including processors, minutes extraction and configured local/provider services. The Vietnamese topic-preview path in that revision imports `backend/app/services/topic_briefs.py`, which is absent from the tracked backend branch at the time of this check. Supply that compatible service and its dependencies on the target backend before using Vietnamese previews. The local reference project contains the service; this frontend publication does not deploy or publish backend files.

API/LLM failures remain visible and retain the draft. Frontend tests with controlled HTTP responses establish UI/API wiring; they do not prove that the deployed service or model is available.

## Verification

`npm test`, `npm run typecheck` and `npm run build` validate the frontend.
Minutes tests use real React components/router/client with HTTP responses
substituted at the network boundary. They cover version selection, payloads,
source matching, timestamps, permissions, dirty/busy guards, background
refresh, failed writes and retries. They do not exercise a deployed backend,
speech recognition or an external LLM provider. Additional integration regressions cover topic apply/discard and payload filtering, split/merge/delete, busy navigation, preview version/permission/unmount boundaries, malformed evidence and the complete project-route save/version/source-seek/Word flow.
