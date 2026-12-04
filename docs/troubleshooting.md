# Troubleshooting

Only status codes and request IDs belong in reports. Never include keys, tokens or cookies.

## Contents

- [Local Setup](#local-setup)
- [Sign-In and Sessions](#sign-in-and-sessions)
- [Requests and Outcomes](#requests-and-outcomes)
- [Preview](#preview)

## Local Setup

| Symptom                                       | What to do                                                                                                                                                                                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Certificate warning                           | The generated localhost certificate is self-signed. Accept it locally or supply your own trusted files. No trust store is changed.                                                                                                                                              |
| Port 3446 in use                              | Do not stop that process. Stop only your own starter or set a matching `PORT` and `APP_ORIGIN`. Tests refuse to reuse a running server.                                                                                                                                         |
| Preview refuses provider or XKOVA settings    | Use a clean environment. No `.env` file is needed; do not load other provisioning secrets.                                                                                                                                                                                      |
| Sandbox app stops at startup                  | Check the private settings, the migrated database, the free HTTPS port and the API origin. `XKOVA_API_URL` and `HOLDER_API_URL` must be `https://sandbox-api.xkova.com` or an origin in `XKOVA_ALLOWED_API_ORIGINS`. See [configuration](configuration.md).                     |
| Holder app stops at startup with a valid file | At startup the holder app compares each Member Authentication application with the private file. Compare issuer (including trailing slash), client ID, JWKS URI, namespace, version, origin and callback. See [holder integration](holder-integration.md#sign-in-and-sessions). |
| "Invalid hosted signing destination"          | The launch URL from XKOVA is not on the configured signing origin. Set `XKOVA_SIGNING_ORIGIN` to the value your XKOVA contact gave you.                                                                                                                                         |
| Docker unavailable                            | The database tests did not pass. The tools never manage Docker or unrelated databases.                                                                                                                                                                                          |

## Sign-In and Sessions

| Symptom                                 | What to do                                                                                                                                                                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Holder signed out (401 `SESSION_ENDED`) | Expected. A holder session ends when the provider ID token that created it ends, often after 15 to 60 minutes, and never lasts longer than 60 minutes. Refresh cannot extend it. Sign in again; see [holder integration](holder-integration.md). |
| 401 `SESSION_ENDED`                     | XKOVA rejected the staff or holder session (revoked, expired or inactive). The server blocks (staff) or deletes (holder) its session record and clears the cookie. Sign in again; no saved request is lost or replayed.                          |
| 502 `WORKFORCE_BINDING_MISMATCH`        | The staff session does not match the configured application, tenant, workspace, provider namespace or subject, or the login policy is not 300 seconds with no ACR. Check the private workforce configuration and the staff application.          |
| Sign-in works but actions fail          | Sign-in does not grant staff admission, an action policy, owner wallets, admin Safe roles or token grants. Follow [Console setup](setup-xkova-console.md).                                                                                       |
| Fresh authorization refused             | Add `actionPolicy` to the workforce configuration and check that your provider signs the required `acr` or `amr` values.                                                                                                                         |
| 401 or 403                              | In the preview, select the fixture role again and refresh. Use the exact origin and the right role and resource. A role or ID chosen in the browser never grants access.                                                                         |

## Requests and Outcomes

| Symptom                                             | What to do                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 409 or idempotency conflict                         | Keep the existing operation. Changed input needs a new request. Resolve in-progress or unknown work before another change.                                                                                                                                                                                                                    |
| Stale review                                        | The nonce, owner set or expiry changed. Collect a new review and approvals; never reuse old signatures.                                                                                                                                                                                                                                       |
| Unknown or pending                                  | Refresh the existing operation. A timeout is not a failure.                                                                                                                                                                                                                                                                                   |
| Missing receipt, supply or balance                  | Approval or submission is not confirmation. Failed, review or unknown states never become success.                                                                                                                                                                                                                                            |
| 429                                                 | Wait for `Retry-After`. Local limits are per process.                                                                                                                                                                                                                                                                                         |
| 503 `LOCAL_STATE_BUSY`                              | The server could not reach its own PostgreSQL state in time. It says nothing about any XKOVA operation. Wait for `Retry-After` (2 seconds), refresh, then retry. Requests for the same record queue in the process for up to 20 seconds; staff sessions are checked with XKOVA on every request, so bursts for one session run one at a time. |
| 503 `UPSTREAM_UNAVAILABLE`                          | XKOVA reported `service_unavailable`. Its `Retry-After` is passed on. Wait, then refresh; other reads on the page keep working.                                                                                                                                                                                                               |
| "Connection ended early" or "Outcome not confirmed" | A response did not arrive within the browser limit (reads 20 seconds, changes 60 seconds; the server's XKOVA limit is 55 seconds). The page re-reads the saved request and shows its real state. It never resubmits; continue from what is shown.                                                                                             |
| Holder wallet briefly shows provisioning            | The page checks readiness again over about two minutes, on focus and before saving a review.                                                                                                                                                                                                                                                  |
| Diagnosing a failed request                         | Each failed request writes one JSON line to stderr (`event: request_failed`) with method, route pattern, status, failure class (`local`, `request`, `session` or `upstream`), error class, safe code, upstream status and correlation ID. Bodies, cookies, tokens and keys are never logged. Match it to the browser's `requestId`.           |

## Preview

| Symptom                    | What to do                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Holder transfer restricted | The current role must own its fixture balance; confirmed registry and pause restrictions apply. Staff cannot spend for Alice. |
| State lost after restart   | Preview state is held in memory. A restart clears fixtures but cannot resolve a real chain operation.                         |
