# Architecture

The starter owns separate synthetic-preview and explicitly configured workforce-sandbox compositions. The following section describes the preview; the mounted workforce runtime is described below. One NestJS process serves built React and `/api` over loopback HTTPS. The browser validates snapshots with the same strict Zod contracts used for request boundaries. Synthetic deployment → confirmed allowlist → two-owner mint → holder-controlled transfer → pause/resume restrictions.

`apps/api/src/tokens/token-issuer.service.ts` owns fixture state, integer amounts, permission checks and immutable intents. `preview/preview.controller.ts` validates request bodies and derives actor authority from `SessionService`, never client fields. `PreviewAttempts` rejects changed-input idempotency reuse. Resource reads recheck scope; snapshots omit unrelated resources. No SDK business client is instantiated by the preview composition.

The unique `__Host-token-issuer-preview` cookie is Secure/HttpOnly/Strict and opaque. The public SDK's cookie/CSRF helpers are used as utilities; this does not issue an XKOVA member or staff session. Exact Origin, CSRF, body limits, bounded local rate limits, no-store responses, security headers and safe errors apply. Real replica-effective rate limits and durable runtime sessions remain pending.

React's `useWorkspace` retains retry identity within a browser run and polls only while synthetic work is pending, with deadlines, cancellation and generation/actor checks. Timeout never becomes failure. Unknown operations remain unresolved; restart resets every fixture. Signed provider doubles validate adapter code, not provider or staff authority.

PostgreSQL foundations are independently exercised: AES-256-GCM envelopes bind namespace/reference, external key IDs support rotation, session advisory locks serialize replicas, and each recovery checkpoint commits independently. An enclosing rollback must not discard a staged one-time proof after transport failure. Auth records use application-session expiry; unresolved sandbox financial work uses separate durable retention/fences. Preview domain state and cookies remain **in memory**; foundation tests do not establish restart recovery for live product operations.

The verified inbox foundation checks raw-body signatures with the published SDK, durably inserts/deduplicates, claims with `FOR UPDATE SKIP LOCKED`, and rolls back failed idempotent reconciliation reads. It is not wired to an HTTP route, running worker, released event scope/parser or retry/dead-letter service. Actual chain/XKOVA state must remain authoritative when those are implemented; never apply notification balance/supply deltas.

The sandbox is implemented with published SDK calls. A synthetic approval, request acceptance, quorum, submission or mined-but-failed transaction is not authoritative settlement. See [compatibility](compatibility.md) and [signers](signers.md).

## Product-specific invariants

The preview requires a preconfigured synthetic admin Safe; deployment never creates it. Deployment status/address stays pending until the local confirmation timer. Explorer verification remains explicitly not applicable. One unresolved operation per token serializes mint/registry/pause/transfer. Mint checks precision, cap, active deployment, registry and pause. Distinct fixture owners approve exact immutable intent; supply/policy changes apply only after synthetic confirmation. Staff cannot spend holder balances: Alice/Bob must select their own holder identity. Pause and unlisted-recipient restrictions are rechecked. Preview decimals 0–18 are teaching input, not a claim of every live deployment configuration.

The [preview experience guide](experience.md) documents the presentation boundary and file map. The React guide derives next steps from validated server projections; role handoffs call the existing fixture login route. It cannot confer live authority or treat a UI click as confirmation.

## Explicit Workforce Sandbox

The independently configured workforce entry is separate from preview. Its cookie/CSRF, provider, exact-action, encrypted work/fence, hosted signing and product boundaries are documented in [workforce integration](workforce-integration.md). The [resource request journal](request-receipts.md) adds bounded creation and governance requests with durable recovery; normal assignment with a new sign-in and the resource's own lifecycle remain separate steps.

Both sandbox servers read the XKOVA installation from server configuration (`apps/api/src/config/xkova-origins.ts`): the API origin must be on the built-in or `XKOVA_ALLOWED_API_ORIGINS` allowlist, and the validated `XKOVA_SIGNING_ORIGIN` is returned to the browser through the runtime endpoint.

`sandbox/request-journal.ts` owns bounded resource-request recovery behind `RequestJournalPorts`; `work-state.ts` owns encrypted work/fence contracts and shared safe error classes. The main service composes these with existing auth/signing, keeping creation orchestration separate from older financial workflows.

## Separate Holder Sandbox

The [holder integration](holder-integration.md) owns independent member authentication, current canonical wallet admission and exact ForwardRequest review/signature/relay/reconciliation. `apps/api/src/holder/` and `apps/web/src/holder/` serve the separately configured entry on port 5646. No preview actor switch or workforce routes are mounted there. A distinct legitimate ordinary tenant principal transports build/relay/read calls; it grants no member or staff authority. Browser ceremony material stays bounded in memory, unresolved work/fences survive login expiry, and only a matching confirmed operation plus transaction evidence is displayed as confirmed.
