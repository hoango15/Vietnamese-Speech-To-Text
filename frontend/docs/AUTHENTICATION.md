# Authentication and session workflow (part 2)

This frontend implements sign-in, email-OTP registration, password recovery, session restoration and confirmed logout. It retains the existing Vietnamese UI, protected-route navigation and password visibility controls.

Use a compatible backend with the OTP migrations and Gmail delivery configured. The original [backend OTP contract](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/ac7299592d4246bf159c361786bd95592236450c/backend/OTP.md) documents the server integration. Vite proxies `/api` to `http://localhost:8000`; the production web server must provide the same-origin API proxy.

## Sign-in and protected destinations

1. Submit `POST /api/auth/login` with `{ email, password }`.
2. Accept the returned `Session` (`{ access_token, user }`) and return to the requested application path, including its query and fragment.
3. When no protected destination was requested, open the Dashboard.

The form disables editable fields and mode switches while a request is pending. API failures leave the form available for retry. Sign-in continues to accept legacy short passwords; the stricter new-password rules apply to registration and password reset.

Access tokens remain in memory. Neither passwords, OTP codes nor access tokens are written to localStorage or sessionStorage by the authentication workflow. The backend owns password verification, authorization, rate limits and token validity.

## Registration with email OTP

1. Enter a name, email and matching passwords. New passwords must contain 10-128 characters, at least one ASCII letter and one digit.
2. Send `POST /api/auth/register/otp` with `{ email }`. Open the OTP form only after the backend acknowledges the request with `{ "ok": true }` (normally HTTP202).
3. Enter the six-digit code. The code remains a string so leading zeroes are preserved.
4. Send `POST /api/auth/register` with `{ email, full_name, password, otp }`.
5. After account creation, sign in through `/api/auth/login`. If this automatic sign-in fails, retry from the login form; registration is not repeated.

The resend button waits 60 seconds and uses the same registration OTP endpoint. Changing the name during that cooldown does not require another code for the unchanged email. Invalid codes and API errors preserve the entered data for correction and retry.

## Password recovery

1. Send `POST /api/auth/forgot-password` with `{ email }`. Advance only when the backend acknowledges `{ "ok": true }`.
2. Enter the six-digit OTP and matching new passwords.
3. Send `POST /api/auth/reset-password` with `{ email, otp, new_password }`.
4. Return to sign-in and report success only after the reset endpoint confirms `{ "ok": true }`.

An HTTP200 response containing `{}`, `null` or `{ "ok": false }` does not confirm a password reset. The recovery form keeps its OTP and password fields so the user can retry. A rejected or expired code also leaves the form editable. Resend uses the recovery endpoint after the 60-second cooldown.

The server enforces OTP expiration, single use and attempt limits. The documented OTP contract uses a five-minute lifetime, five verification attempts and up to five code requests per hour for each flow. The frontend countdown only controls resend availability; it is not the authority for code validity. Recovery messaging does not confirm whether an email address exists.

## Session restoration and expiry

- `AuthProvider` calls `POST /api/auth/refresh` during application startup and waits for restoration to finish before completing initialization.
- Refresh uses the backend's HttpOnly cookie and returns a new `Session`. The frontend cannot read that cookie.
- API requests include cookies and use the current memory token in the Bearer header.
- Simultaneous expired requests share one refresh. A retry uses the refreshed token, and an old request cannot be replayed under a newer login.
- A bootstrap refresh failure leaves sign-in usable. It does not show an expiry warning when no session was established.
- When an established session ends, the login UI explains that another sign-in is required. A later successful login clears the expiry state.
- A temporary refresh outage is reported as a request error; it does not clear an otherwise active session as though the server rejected it.

Cookie flags, HTTPS, allowed origins, session revocation and refresh rotation are backend/deployment responsibilities. The frontend does not grant roles or extend a server session on its own.

## Confirmed logout

Opening `/logout` asks for confirmation. Cancel returns to the previous workspace destination without sending a logout request.

Confirmation sends `POST /api/auth/logout` with cookie and Bearer credentials. Both existing success contracts are supported: HTTP204 without a body, or a JSON acknowledgement `{ "ok": true }`. The memory session is cleared only after confirmation. A server outage or an unconfirmed JSON response keeps the session and exposes retry controls.

The server must revoke the session and expire the refresh cookie. Clearing a frontend token alone does not revoke a server session.

## Navigation while authentication is pending

Leaving the login, recovery or logout page aborts that page's pending requests. Late responses are ignored even if the transport completes after cancellation. An abandoned registration does not start automatic sign-in, and an abandoned login or logout cannot replace or clear a newer memory session.

Cancellation does not undo a registration, reset or logout already accepted by the server. If navigation interrupts an operation, the next sign-in or refresh establishes the current server state.

## API summary

| Endpoint | Request | Successful response |
| --- | --- | --- |
| `POST /api/auth/register/otp` | `{ email }` | HTTP202, `{ ok: true }` |
| `POST /api/auth/register` | `{ email, full_name, password, otp }` | HTTP201, `User` |
| `POST /api/auth/login` | `{ email, password }` | `Session` |
| `POST /api/auth/refresh` | Refresh cookie | `Session` |
| `POST /api/auth/forgot-password` | `{ email }` | HTTP202, `{ ok: true }` |
| `POST /api/auth/reset-password` | `{ email, otp, new_password }` | `{ ok: true }` |
| `POST /api/auth/logout` | Cookie and Bearer credentials | HTTP204 or `{ ok: true }` |

Handle HTTP400/422 validation errors, HTTP401 authentication failures, HTTP409 registration conflicts, HTTP429 rate limits and HTTP503 service outages as server responses. Error details are shown without dumping rejected password values or raw validation objects.

Profile editing and changing an already-authenticated account's password remain part of the account/settings module. This publication does not change those routes, the backend, other frontend modules or deployment settings.

## Verification

From `frontend/`:

```sh
npm ci
npm test
npm run typecheck
npm run build
```

Focused checks:

```sh
npm test -- src/features/auth/LoginPage.test.tsx src/features/auth/LogoutPage.test.tsx src/features/auth/AuthProvider.test.tsx src/shared/api/client.test.ts
```

Coverage includes registration before sign-in, OTP resend/correction, password reset acknowledgement failures, cancellation during every authentication stage, session restoration/expiry/new-login races, logout retry, HTTP204 compatibility, in-memory token storage and the existing protected-route integration tests.

These checks use the real React components and API client with controlled HTTP responses. They do not prove that Gmail delivered a message to a real inbox or that a particular deployed backend has the required migrations and configuration. No SMTP keys, production credentials or real OTP codes belong in the frontend repository.