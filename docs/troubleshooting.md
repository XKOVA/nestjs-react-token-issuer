# Troubleshooting

- **Certificate warning:** generated self-signed localhost TLS; accept locally or supply your own trusted files. No trust store is modified.
- **Port 3446 occupied:** do not kill its listener. Stop only your own starter or select matching `PORT`/`APP_ORIGIN`; tests deliberately reject existing servers.
- **Preview refuses provider/XKOVA settings:** use a clean environment. No `.env` file is needed; do not load parent provisioning secrets.
- **Sandbox fails at startup:** check the explicit private settings, migrated database, free HTTPS listener and the API origin. `XKOVA_API_URL` and `HOLDER_API_URL` must be `https://sandbox-api.xkova.com` or an exact origin listed in `XKOVA_ALLOWED_API_ORIGINS`; `XKOVA_SIGNING_ORIGIN` must be an exact `https://` origin. See [configuration](configuration.md). Never add a fixture fallback.
- **"Invalid hosted signing destination":** the launch URL XKOVA returned is not on the configured signing origin. Set `XKOVA_SIGNING_ORIGIN` to the value your XKOVA contact gave you for that installation.
- **401/403:** select the fixture actor again, refresh CSRF, use exact origin and the correct role/resource. A browser role/ID never grants access.
- **409/idempotency conflict:** preserve the existing operation; changed input needs a new explicit intent. Resolve in-flight/unknown work before another mutation.
- **Stale review:** nonce, owner set or expiry changed. Collect a new review/approvals; never reuse old signatures.
- **Unknown/pending:** refresh the existing operation. Timeout is not failure. Preview restart clears fixtures but cannot resolve any real chain operation.
- **Missing receipt/supply/balance:** approval/submission is not confirmation; failed/review/unknown cannot produce success.
- **Holder transfer restricted:** current actor must control its fixture balance; confirmed registry and pause restrictions apply. Staff cannot spend for Alice.
- **429:** respect Retry-After. Local process limits are not a deployed distributed rate-limit system.
- **503 `LOCAL_STATE_BUSY`:** the staff or holder BFF could not reach its own PostgreSQL state in time (pool connect, record lock, statement or in-process wait bound). It says nothing about any XKOVA operation. Wait for `Retry-After` (2 seconds), refresh the existing state, then retry. Same-record requests queue in process without holding a pooled connection (20 second bound); a staff session is still revalidated with XKOVA on every request, so heavy bursts for one staff session serialize. A 502 still means the upstream outcome could not be verified.
- **Holder signed out (401 `SESSION_ENDED`):** expected. A customer-OIDC holder session ends when the provider ID token that created it ends, and never lasts longer than the 60 minute application session. That is often 15 to 60 minutes, depending on the provider's ID token lifetime. Refresh cannot extend it. The holder signs in again; see [holder integration](holder-integration.md).
- **502 `WORKFORCE_BINDING_MISMATCH`:** the staff session does not match the pinned application, tenant, workspace, provider namespace or subject. This is a configuration fault, not an ended session; check the private workforce configuration.
- **401 `SESSION_ENDED`:** XKOVA rejected the staff or holder session itself (revoked, expired or inactive). The BFF blocks (staff) or deletes (holder) its local session record, clears the session cookie and the page returns to sign-in. Sign in again; no saved request is lost or replayed.
- **503 `UPSTREAM_UNAVAILABLE`:** the XKOVA platform reported `service_unavailable`. Its `Retry-After` is forwarded when well formed. Wait, then refresh; other page reads load independently and keep showing.
- **"Connection ended early" / "Outcome not confirmed":** a mutation's response did not arrive within the browser budget (reads 20 seconds, mutations 60 seconds; the BFF's own XKOVA deadline is 55 seconds). The page re-reads the saved request and workspace and shows their real state. It never submits the mutation again; continue from the state shown.
- **Diagnosing a failed request:** each failed request writes one JSON line to stderr (`event: request_failed`) with the method, matched route pattern, status, failure class (`local`, `request`, `session` or `upstream`), error class, safe code, upstream status and correlation ID. Bodies, cookies, tokens, keys and concrete paths are never logged; match the line to the browser's `requestId`.
- **Holder wallet briefly shows provisioning:** the holder page re-checks readiness on a bounded backoff (about two minutes, and again on focus) and again before saving a review. The server readiness gate is unchanged.
- **Docker unavailable:** database checks did not pass. The tools never manage the operator's Docker app or unrelated databases.
- **Provider sign-in works but actions fail:** sign-in alone does not grant staff admission, fresh-action assurance, owner wallets, admin Safe roles or token entitlements. Follow [Console setup](setup-xkova-console.md) rather than weakening assurance.

Only sanitized status codes and request IDs belong in reports.
