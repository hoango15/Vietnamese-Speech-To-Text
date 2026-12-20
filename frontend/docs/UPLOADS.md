# File upload and browser recording

Part 6 provides file selection, drag and drop, sequential batch upload, resumable chunks, browser audio recording and optional post-upload processing. Open the project's **Tệp nguồn** tab. The project must be active and grant `can_edit`.

## Upload workflow

Select supported files or drop them into the upload area. The project content type determines allowed extensions: VIDEO accepts video, IMAGE accepts images, AUDIO accepts audio, and LECTURE accepts audio/video. A TEAM project without a content type can accept a mixed image/audio/video batch. Empty files, incompatible extensions and files exceeding the server's advertised size limit are rejected. The backend validates names, actual file content, project membership and size again.

**Tải lên** saves sources without starting jobs by default. Each file is initialized, uploaded in chunks up to 5 MiB and completed before the next file begins. Completing a source reloads the project's media. The backend chooses the authoritative media ID and may normalize browser recordings; original and stored file sizes can differ.

**Tạm dừng** aborts the current upload request. Choose **Tiếp tục** to read the authoritative offset and send the remaining bytes. Resume metadata is stored per account and project: upload ID, filename, original byte count and last-modified time. File content and authentication tokens are not stored in this metadata. After a page reload, select the original file with matching metadata. Upload also works when browser storage is unavailable, but resume metadata cannot then survive closing the page.

**Hủy phiên** requests server cancellation. File selection stays locked until cancellation finishes. Failed cancellation retains the file and metadata for retry. A terminal EXPIRED, FAILED or CANCELED session clears its local resume reference and keeps the selected file available for a fresh upload. A permission error does not silently discard resumable data.

## Interrupted connections

The chunk uploader handles HTTP 409 offset conflicts and interrupted responses caused by a network TypeError or HTTP 502/503/504. It reads upload status before resending anything, so bytes already accepted by the server are not sent again. Recovery is limited to three attempts without forward progress; network retries use short increasing delays and can be aborted immediately. When retries are exhausted, the remaining bytes can be resumed by the user.

Non-completed sessions must return an integer offset between zero and the original file size, with an expected size matching the selected file. Closed sessions and malformed offsets fail instead of reporting 100%. A COMPLETED session is accepted without resending the original bytes, including when recording normalization changed its size. `/complete` is still called to obtain the existing authoritative Media response.

Only chunk recovery is automatic. Initialization and completion errors remain visible, and their recoverable metadata/selection is retained. The backend's `/complete` operation must be idempotent so a lost completion response can be resumed safely. The backend controls upload expiry (the reference backend uses one day) and physical temporary-file cleanup.

## Optional processing after upload

Enable **Xử lý sau khi tải lên** before starting a batch. Options are locked while upload, processing submission or recording is active.

- Audio/video: choose TXT, SRT/VTT exports, meeting minutes and automatic speaker separation. An optional speaker count must be an integer from 1 to 20. The reference API requires at least minutes or speaker separation for transcription jobs. A timestamped transcript remains available even when no extra transcript export is selected.
- Image: request OCR text/TXT. Audio-only options, subtitles, speaker count and billing mode are omitted from the request.
- Mixed batches: each completed media kind determines its job payload. Image settings do not leak audio-only fields into OCR jobs.
- Server capabilities are loaded from `/system/capabilities`. Unsupported or unavailable processing options prevent automatic processing before uploading the batch; the user can switch back to upload-only. The API remains authoritative if service availability changes during upload.

A successful submission uses the returned media ID and creates a job through the existing processing/payment service. The project opens processing history for the new source after upload and recording/editor navigation guards are clear. Old job search/status/page filters are removed so the new job can be found. Source changes, uploads and pending submissions retain the existing navigation lock.

When a recording still has live-text drafts, the upload remains visible. Save the TXT draft or explicitly discard it before automatic history navigation. Media selection and processing history do not silently replace unsaved editor content.

If submission fails, the uploaded media remains saved. Inspect its processing history before **Thử tạo tác vụ**: a lost response can mean the server already created the job. No job POST is retried automatically. The backend must reject a duplicate active job for the same media and enforce resource charging. An explicit retry uses the saved media ID and never reuploads its bytes. **Chỉ giữ tệp đã tải** dismisses the pending submission, retains the source and allows the remaining batch to continue.

## Payment confirmation

When billing is advertised and the account is not ADMIN, the upload options offer free or paid mode. Paid mode does not send an unconfirmed job request: the existing service hands off to a quote page. HTTP 402 also creates a per-file quote link. The user opens the quote and confirms processing there.

Upload does not top up a wallet, confirm a charge, attach `confirmed_credits` or automatically accept a quote. If an earlier batch item needs checkout and a later item starts successfully, the upload panel stays open so the earlier checkout link remains available. The history link still allows the user to inspect jobs manually.

## Browser recording

Recording is available for AUDIO, LECTURE or untyped projects. It requires HTTPS or localhost, microphone access, MediaRecorder with a supported audio format, and the browser's speech-recognition API. The existing interface targets compatible Chrome/Edge browsers. The microphone is requested only after **Bắt đầu thu**.

The browser records actual audio while speech recognition provides a separate live-text draft. Browser recognition may send audio to its provider; server transcription and configured Colab/AI services are separate operations. Network or recognition errors can stop live text while the audio recording continues.

Stop recording to preview audio, edit/download the text draft, download audio or choose **Dùng bản thu làm nguồn**. The selected recording uses the same upload, resume and optional-processing flow as a selected file. Choosing a recording is not itself an upload. Discarding unsaved recording/text asks for confirmation; leaving the recording view releases microphone tracks and revokes preview URLs. The recording limit is 60 minutes or the smaller of the server limit and 100 MiB. The byte/time limit is checked on recorded chunks and timer ticks, so the final file can slightly exceed it and fail upload validation; download and split it if needed. A browser refresh cannot restore audio or text kept only in memory; download or upload it first.

## API contract

Paths are relative to `/api`; requests use the existing authenticated client.

| Method and path | Contract |
| --- | --- |
| `GET /system/capabilities` | `asr`, `ocr`, `diarization`, `llm`, `asr_model`, `max_upload_bytes`; optional `asr_provider`, `billing_enabled`. |
| `POST /uploads/init` | `{ project_id, file_name, mime_type, expected_size_bytes }`; returns Upload. |
| `GET /uploads/{id}` | Returns `upload_id`, `uploaded_size_bytes`, `expected_size_bytes`, `upload_status_code`. Only the upload creator may resume it. |
| `PATCH /uploads/{id}` | Raw bytes, `Content-Type: application/octet-stream`, integer `Upload-Offset`; returns Upload. Each chunk is at most 5 MiB. |
| `POST /uploads/{id}/complete` | Idempotently validates/finalizes the source and returns Media with `media_file_id`, matching `project_id`, source `media_kind_code`, filename, MIME, size and metadata. |
| `DELETE /uploads/{id}` | Cancels the creator's incomplete upload. Server acknowledgement; errors retain local resume data. |
| `POST /projects/{id}/jobs` | `{ media_file_id, is_minutes_requested, is_diarization_requested, requested_exports, expected_speaker_count?, billing_mode? }`; returns the matching Job. |
| `POST /payments/resources/quote` | Existing checkout page obtains the authoritative quote. No automatic acceptance is performed by upload. |
| `GET /projects/{id}/media` | Project media refresh after every completed source. |
| `GET /projects/{id}/jobs` | Authoritative history for inspecting submitted jobs and uncertain responses. |

A completed upload must belong to the current project and be an ORIGINAL source. A returned job must match the project/media IDs. The frontend does not treat a response from another project as permission to start processing. All requests require backend authorization; UI visibility is not a security boundary.

Leaving the upload view aborts upload requests and suppresses stale callbacks. A job already submitted to the server may continue even if the browser stops waiting; check history rather than assuming the server rolled it back. This publication changes frontend code only and does not deploy the backend, worker, models, billing settings or storage cleanup.

## Verification

```sh
cd frontend
npm ci
npm test
npm run typecheck
npm run build
```

Tests cover byte-accurate resume, accepted chunks with lost responses, offset conflicts, retry limits and aborts, normalized completed uploads, malformed/terminal sessions, duplicate starts, cancellation, permissions, sequential batches, mixed-media job payloads, payment handoffs, retry without reupload, checkout retention, recording data and draft-safe history navigation. Browser media APIs and HTTP endpoints are controlled test dependencies; these checks do not certify live microphone/browser compatibility or a deployed provider/payment integration. Container checks remain in the frontend CI workflow.