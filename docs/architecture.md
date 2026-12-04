# Architecture

The starter has three separate compositions: the synthetic preview, the staff (workforce) app and the holder (member) app. Each runs as a NestJS process that serves its built React page and `/api` over loopback HTTPS. The browser validates responses with the same strict Zod schemas the server uses for requests.

## Contents

- [Preview](#preview)
- [Preview Product Rules](#preview-product-rules)
- [Staff App](#staff-app)
- [Holder App](#holder-app)
- [Shared Foundations](#shared-foundations)

## Preview

The preview journey is: synthetic deployment, confirmed allowlist, two-owner mint, holder transfer, then pause and resume.

- `apps/api/src/tokens/token-issuer.service.ts` owns fixture state, integer amounts, permission checks and saved requests.
- `apps/api/src/preview/preview.controller.ts` validates request bodies and takes the actor from `SessionService`, never from client fields. `PreviewAttempts` rejects reuse of an idempotency key with changed input.
- Reads check scope again, and responses omit unrelated resources. The preview creates no SDK business client.

The `__Host-token-issuer-preview` cookie is opaque, Secure, HttpOnly and SameSite=Strict. The SDK's cookie and CSRF helpers are used as utilities; the preview issues no XKOVA member or staff session. Exact origin, CSRF, body limits, local rate limits, no-store responses, security headers and safe errors apply. Rate limits are per process, and preview sessions are held in memory.

React's `useWorkspace` keeps the retry identity within a browser run and polls only while fixture work is pending, with deadlines, cancellation and actor checks. A timeout never becomes a failure. Unknown operations stay unresolved, and a restart resets every fixture.

## Preview Product Rules

- Deployment needs a preconfigured synthetic admin Safe and never creates one. Status and address stay pending until the local confirmation timer fires. Explorer verification does not apply.
- One unresolved operation per token serializes mint, registry, pause and transfer.
- Mint checks precision, cap, active deployment, registry and pause.
- Separate fixture owners approve the unchanged request. Supply and policy change only after synthetic confirmation.
- Staff cannot spend holder balances: Alice and Bob act as themselves.
- Pause and unlisted-recipient restrictions are checked again on transfer.
- Preview decimals 0 to 18 are teaching input, not a statement about every real deployment.

The [preview walkthrough](experience.md) covers the page and its file map. The guide derives next steps from validated server data; role changes call the fixture login route.

## Staff App

The staff app is separate from the preview. Its sign-in, cookies, CSRF, fresh authorization, encrypted work and fences, hosted signing and product operations are described in [workforce integration](workforce-integration.md). [Resource requests](request-receipts.md) adds creation and governance requests with recovery.

- `apps/api/src/auth/oidc.ts` and `workforce.ts`: provider sign-in and staff sessions on `@xkova/sdk/workforce-bff`.
- `apps/api/src/sandbox/request-journal.ts`: resource-request recovery behind `RequestJournalPorts`.
- `apps/api/src/sandbox/work-state.ts`: encrypted work and fence records and shared error classes.
- `apps/api/src/sandbox/service.ts`: composes these with sign-in and signing.

Both sandbox apps read the XKOVA installation from server configuration in `apps/api/src/config/xkova-origins.ts`. The API origin must be built in or listed in `XKOVA_ALLOWED_API_ORIGINS`, and the validated `XKOVA_SIGNING_ORIGIN` reaches the browser through the runtime endpoint.

## Holder App

The [holder app](holder-integration.md) has its own member sign-in on `@xkova/sdk/member-bff`, member wallet and transfer review, signing, relay and reconciliation. `apps/api/src/holder/` and `apps/web/src/holder/` serve it on port 5646, with no preview role switch or staff routes. A separate tenant API key builds, relays and reads operations; it grants no member or staff authority. Unresolved work and fences outlive the session, and only a confirmed operation with a transaction hash is shown as confirmed.

## Shared Foundations

PostgreSQL stores use AES-256-GCM records bound to namespace and reference, key IDs that allow rotation, advisory locks across replicas and checkpoints that commit independently. A rollback cannot discard a saved one-time proof after a network failure. Sign-in records expire with the session; unresolved financial work has separate retention and fences.

The webhook inbox verifies raw-body signatures with the SDK, inserts and deduplicates events, and claims them with `FOR UPDATE SKIP LOCKED`. The staff app wires it to an optional ingress route and worker; see [workforce webhooks](workforce-webhooks.md). XKOVA reads stay authoritative; event balance or supply values are never applied.

A synthetic approval, accepted request, reached threshold, submission or mined-but-failed transaction is not settlement. See [compatibility](compatibility.md) and [signer boundaries](signers.md).
