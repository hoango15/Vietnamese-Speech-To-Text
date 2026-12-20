# Processing, progress and historical results

This frontend uses the configured backend for recognition, billing and result storage. It does not run speech recognition in the browser. For processing immediately after upload or recording, see [UPLOADS.md](UPLOADS.md).

## Start processing an existing source

Open a project, select an original source and use the processing panel. Editing permission, a non-deleted project, available capabilities and a successful active-job check are required. Active-job checks include every page of both QUEUED and RUNNING jobs. The backend must also reject duplicate active jobs for the same source.

Audio and video require at least one of speaker identification or meeting minutes. Speaker identification requires the advertised diarization capability; the optional speaker count must be an integer from 1 to 20. Images use OCR and do not submit audio-only processing fields. A glossary can be selected when the backend supplies one.

When `billing_enabled` is advertised, members can choose free Colab processing or paid processing. Paid processing first offers a link to the existing quote and confirmation screen; this panel never supplies `confirmed_credits`. A 402 response also offers that screen with the exact project, media and options. ADMIN accounts can explicitly choose Colab or Deepgram using `admin_asr_provider`; the backend remains responsible for authorization and accounting. Provider availability uses `asr_options` when supplied, including explicit false values. Older capability responses fall back to the existing ASR rules; a quote or job request can still report provider unavailability.

TXT is optional. Video SRT/VTT output starts selected and can be cleared. Only selected formats are sent in `requested_exports`; when none are selected, the field is omitted and backend defaults apply. OCR never requests subtitles, diarization, billing mode or an ADMIN audio provider.

Checkout links belong to the current project, media, permissions and processing options. Changing that context clears the link and aborts the pending client submission. Late responses cannot display the old checkout, job or success notice. An abort or lost connection does not prove the server canceled a submission: check processing history before submitting again. The returned job must match the submitted project and source.

## Progress and history

The source panel shows the selected job's progress, stages, elapsed time, errors and cancel/retry actions. Standalone active cards poll every two seconds. The history tab instead refreshes its collection every two seconds, including filtered membership and the total count, without duplicate detail polling for every card.

History stores `jobs_q`, `jobs_status` and `jobs_page` in the project URL. Changing filters resets the page. If the final page empties, history opens the final remaining page while retaining the other parameters. Invalid page numbers are normalized before requesting the API.

Collection timers do not overlap slow requests. Changing project, filters or page aborts the old refresh; cancel/retry and manual refresh discard older responses. After data has loaded, a temporary refresh failure preserves the rows and displays a retry message. Editing actions remain disabled while that refresh error is visible. A successful manual refresh or subsequent timer clears the error. Initial-load errors have an explicit retry action.

Cancel and retry remain server operations; frontend status changes only after a successful response. Authorization, legal status transitions, refunds and duplicate prevention must be enforced by the API.

## Historical job results

A succeeded history row opens `GET /api/jobs/{job_id}/results`. The dialog keeps the returned transcript version, speaker names, original words when available, OCR text, minutes metadata, topics/evidence, decisions, action titles/status, notes and task exports. Minutes show the transcript version they were based on and warn when it differs from the returned transcript. Source and export downloads use the IDs returned for that job. A source ID that conflicts with the selected job is rejected and can be retried.

Transcript, topic/evidence, decision and action timestamps open the corresponding historical source using `tab=transcript`, `media={job.media_file_id}` and `t={milliseconds}`. Job filters remain in the URL. Playback waits for the selected source's metadata and never starts automatically. The transcript editor on that route loads the current transcript for the selected source; the dialog is the view of the historical version. If the original source is unavailable, the project displays the existing source-selection error instead of silently using another source.

A standalone results dialog without a source handler omits playback links. Negative or non-finite timestamps are also omitted. Evidence text remains visible.

## Backend contract

All routes below are relative to `/api`, use the existing authenticated API client and must check project access on the server.

| Route | Required behavior |
| --- | --- |
| `GET /system/capabilities` | Supply ASR/OCR/diarization/LLM capabilities and optional `billing_enabled`, `asr_options.colab` and `asr_options.deepgram`. |
| `GET /glossaries?page_size=100` | Supply available glossary IDs and names. |
| `GET /projects/{id}/jobs` | Accept `q`, `status`, `page` and `page_size`; return `{ items, total }` for the authorized project. |
| `POST /projects/{id}/jobs` | Accept media ID, optional glossary/provider/billing/export choices, minutes/diarization flags and optional speaker count. Return a job bound to that project and media, or an actionable error. |
| `GET /jobs/{id}` | Return progress, status, timings, stages and errors for the authorized job. |
| `POST /jobs/{id}/cancel` and `/retry` | Validate the transition and return the resulting job. |
| `GET /jobs/{id}/results` | Return `{ media, transcript, minutes, exports, ocr }` bound to that historical job. Optional transcript fields include speaker names and `original_text`; minutes include transcript ID/version and optional metadata/source timestamps. |
| `POST /media/{id}/playback` | Issue the existing same-origin source playback URL and expiry. |
| `GET /media/{id}/download` and `/exports/{id}/download` | Authorize and stream the selected source or job export. |

The payment screen uses the existing quote and confirmation contract. A frontend selection alone neither purchases credits nor confirms a charge. Backend/provider configuration is required for real processing and billing.

## Verification

Run from `frontend`:

```sh
npm test
npm run typecheck
npm run build
```

Focused regressions cover checkout context changes and late responses, member/ADMIN/provider gates, selected exports, history refresh/filter/pagination races, transient refresh recovery, historical metadata, source binding and metadata-ready navigation without autoplay. Tests exercise the real React components with controlled network/media boundaries. They do not verify live providers, real payments, microphone hardware or a deployed backend. Container routing and startup checks are documented in [DOCKER.md](DOCKER.md).
