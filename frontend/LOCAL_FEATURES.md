# Local frontend additions

This branch includes frontend source recovered from the local Thanh Am workspace. Existing multilingual glossary, settings security, assistant conversations, role guards and transcript deep links remain in place.

- Workspace appearance adds Tet, Christmas and Mid-Autumn themes. The organization API supplies `season`; the default layout remains usable when no seasonal value is available. Administrators choose the workspace theme, while each account keeps its light/dark preference.
- `features/help` provides local onboarding content and an upload-options practice view. Open **Hướng dẫn thao tác** in the assistant to use it without replacing server-provided guides.
- `features/profile` composes the existing account profile with company details, wallet information and explicit avatar loading/upload. The avatar API is only requested after a user action.
- `NotificationBell.tsx` is an exported preview component that accepts both the existing `message/read_at` and local `body/is_read` notification shapes. The existing header link and notifications page remain the default navigation.
- Vietnamese search matching supports accent-insensitive highlighting without changing the `/search/transcripts` API, project filter, or `media/t` deep-link format.
- Route errors offer a reload action. An outdated module build reloads at most once per build, preserving the current URL.
- `GlossaryCsvTools.tsx`, `local-csv.ts` and `local-csv-import.ts` preserve the local workspace-dictionary adapter for `canonical_text/aliases`. They are separate from the default `term/definition/language_code` glossary. Consumers must supply the selected dictionary and permissions; the default glossary retains VI/EN filtering and its existing CSV contract.
- `LogoutPage.css` preserves the local exit-page artwork styles as an optional asset; the existing logout confirmation and cancellation flow is unchanged.

Responsive and component regression tests accompany these additions. No backend, database migrations, uploaded data, credentials or generated build output are part of this frontend publication.
