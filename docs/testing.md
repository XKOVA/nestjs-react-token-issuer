# Testing

Ordinary tests need no accounts, provider credentials or network access. Auth0/Cognito end-to-end runs are optional, change-based maintenance checks, not release gates; see [optional live testing](optional-live-testing.md).

Run `npm run check`, `npm test`, `npm run test:db`, build then `npm run test:e2e`, and `npm run test:standalone` when packaging changes. Public CI uses no secrets, read-only permissions and revision-pinned Actions. Live automation, if added, may run only reviewed code, never fork code with credentials.

Unit tests exercise product authority, frozen reviews, exact precision, state transitions and retry identity. OIDC tests use genuinely signed local fixture tokens and controlled HTTPS fetch doubles to reject wrong signature/issuer/audience/nonce/expiry. HTTP tests bind ephemeral ports and verify cookie uniqueness, Origin/CSRF/strict input, response redaction, resource scope, duplicate retries and logout denial. No maintainer accounts or real provider calls are needed.

Real PostgreSQL tests cover initial/repeated migration CLI, encrypted restart reads, cross-instance locks, durable checkpoints after failure, no deleted-record resurrection, TTL/cleanup CLI and key rotation. Verified raw-body inbox tests cover tampering/size, deduplication, failed processing rollback and concurrent/restarted workers. These are generic encrypted-store foundations; no member session is used to impersonate staff.

Browser tests use bundled headless Chromium, their own port (default 3446, override with `E2E_PORT=4446`), bounded state assertions, no retries-to-green, desktop/390px layout, keyboard activation and axe. They reject external browser requests and produce ignored synthetic screenshots. Live recordings/secrets never belong in this folder. If a required engine/database is unavailable, report failure/Not run rather than pass.

Preview is ephemeral. No deterministic test certifies live staff/member registration, owner signatures, device behavior, funding, on-chain supply or settlement, or fresh-account setup. `npm run test:live` exits 2 and points to the optional live checklist.

The [experience guide](experience.md) maps the guided walkthrough, inline validation, role handoffs, dialog focus/failure feedback and regression scope. `tests/e2e/experience.spec.ts` adds interaction checks; it does not replace live acceptance evidence. Failure injection only aborts requests or returns an explicit error; it never fabricates a successful upstream action.

## Screenshot checkpoints

Main browser journeys save named synthetic checkpoints under each test’s `test-results/.../steps/` and attach the PNGs to Playwright results: welcome/workspace, exact review, independent approvals where applicable, confirmed outcome/receipt and logout. Existing mobile snapshots remain available. Failure capture is restricted to visibly synthetic loopback pages. Output is ignored and may be replaced by the next run. No provider login, token, credential, cookie or real signing image belongs in public artifacts.

## Notification regressions

`tests/e2e/feedback.spec.ts` extends T15/AC15 with persistent viewport errors after scrolling, safe support-details dialogs, Escape/focus/dismissal, explicit single-attempt failure behavior and mobile errors above native modal backdrops. Existing experience/product tests also verify input preservation, role handoffs and read-only details. Notification timing uses a controlled browser clock; injected responses are explicit failures, never fabricated successes.

## Guided-tour project

The `guided-tour` project owns a second fresh fixture server, distinct from the existing product regressions. `E2E_TOUR_PORT` defaults to `E2E_PORT + 100` (4546 with the recommended 4446 base). Both ports must be free and distinct; neither server is reused or an operator application stopped. Run the usual build and `E2E_PORT=4446 npm run test:e2e` for both projects. `tests/e2e/tour.spec.ts` covers the complete primary process, role handoffs and authoritative synthetic results while exercising actual TourKit controls. It also checks opt-in/no automatic popup, Back/arrow keys, Escape/focus, mobile/reduced-motion layout, safe target failure and no mutations from explanatory controls. The provider makes no external calls.

The workforce [resource request journal](request-receipts.md) has its own RS test IDs, listed in that guide.

The owned PostgreSQL test runner uses a bounded private tmpfs data directory to isolate transient fixtures from shared Docker disk I/O. PostgreSQL WAL, `fsync` and synchronous commits stay enabled; foundation checks assert those settings. This tests real database transactions, locks and persistence across application/helper restart, not host power-loss durability. The normal application's configured database/volumes are unchanged. Forward a focused Vitest filter with `npm run test:db -- tests/integration/workforce-runtime.test.ts -t RS16`; only the unique test container is stopped. `WORKFORCE_TEST_DIAGNOSTICS=1` adds synthetic route/status/timing diagnostics, omitting callback queries, tokens and request bodies.

## Holder-Specific Checks

The [holder guide](holder-integration.md#focused-verification) lists scoped unit, owned PostgreSQL and bundled-Chromium commands and their HT acceptance IDs. The holder database runner owns a separate uniquely named container; its browser configuration owns port 6746 and intercepts all external requests. These checks are synthetic and do not replace real provider, signature or chain evidence.
