# Project voice sample library

Open a project, choose an audio/video source with an existing transcript, select **Bản ghi**, then **Người nói**. If no transcript exists, process the source first to make the speaker dialog available. The speaker dialog includes **Hồ sơ giọng của dự án**, with the selected source preselected when it is an original audio/video file. Profiles belong to that project.

## Register and manage samples

Editors can register a named sample from an existing original audio/video source. Enter start/end times in seconds, including millisecond precision. The interval must be 5–30 seconds, start at zero or later, and fit within the source's known duration. Names are trimmed and must contain 1–200 characters. Images and generated media are excluded. Use a clear segment with one speaker; the server can still reject a silent or unsuitable sample.

A successful registration queues sample processing. Profiles show **Đang xử lý**, **Sẵn sàng**, **Lỗi mẫu giọng** or **Đã tắt**. Enabled pending profiles refresh every 2.5 seconds. Slow requests do not overlap; closing the dialog aborts refresh requests. A temporary background error retains the displayed profiles and offers retry. A later successful poll clears the error. Initial-load or explicit reload failures have a retry action. Editing is disabled while the relevant list is loading or has a refresh error.

Editors can rename a profile, enable/disable it, and retry an enabled failed profile. A pending profile can also offer retry when the server returns `can_retry` for a stale registration. Failed requests preserve the enrollment draft and display the server's error. Registration fields stay locked while a mutation is pending. Closing the library aborts the client mutation and suppresses late notices; if the server already accepted it, check the profile list before registering again.

Viewers can read profiles and statuses. Deleted projects do not expose profile mutations. The API must enforce these permissions independently of the frontend.

When subsequent processing enables speaker identification, the compatible backend can match ready, enabled profiles and suggest speaker names. Matched speakers display **Nhận diện từ mẫu giọng** in the speaker dialog. Users should review suggested names. Renaming a profile does not rewrite historical transcripts in this interface.

## Backend prerequisites and API

All routes are relative to `/api` and use the existing authenticated API client. The backend must validate project access, write permission, source ownership, sample duration and profile state. The frontend does not receive voice embeddings.

| Route | Contract |
| --- | --- |
| `GET /projects/{project_id}/voice-profiles` | `{ items, total }`. Each item includes `voice_profile_id`, `display_name`, `status` (`PENDING`, `READY`, `FAILED`), `enabled`, `error_message`, and optional `can_retry`. |
| `POST /projects/{project_id}/voice-profiles` | `{ display_name, media_file_id, start_ms, end_ms }`; queue registration and return the profile. Times are integer milliseconds. |
| `PATCH /projects/{project_id}/voice-profiles/{profile_id}` | `{ display_name }` or `{ enabled }`; return the updated profile. |
| `POST /projects/{project_id}/voice-profiles/{profile_id}/retry` | Retry an enabled failed/stale registration; return the resulting profile. Illegal transitions return an error. |
| `GET /projects/{project_id}/media` | Original source IDs, kinds, filenames and `duration_ms` for sample selection. |
| `GET /projects/{project_id}/speakers?media_file_id={media_id}` | Existing speaker list; optional `name_source: "profile"` identifies matched names. |

The original local backend provides this workflow through `backend/app/api/voice_profiles.py`, `backend/app/services/voice_profiles.py`, migration `017_voice_profiles.sql`, worker registration/recovery tasks and the configured offline speaker encoder. Those backend components must be deployed together on the target server. This frontend publication does not deploy them. Missing API/model/worker support produces a visible request or profile error.

## Verification

Run from `frontend`:

```sh
npm test
npm run typecheck
npm run build
```

Focused tests cover speaker-dialog integration, source selection and millisecond bounds, read-only/deleted-project gates, rename/disable/retry payloads, refresh status/slow requests/transient errors, draft retention and late enrollment cancellation. Tests use real React components with controlled API responses. They do not enroll real voices, run the speaker encoder or verify a deployed worker. See [PROCESSING.md](PROCESSING.md) for job processing and [DOCKER.md](DOCKER.md) for container checks.
