# Testing

Ordinary tests need no accounts, provider credentials or network access. Runs against real Auth0 or Cognito are optional maintenance checks; see [optional live testing](optional-live-testing.md).

## Contents

- [Commands](#commands)
- [What the Tests Cover](#what-the-tests-cover)
- [Screenshot Checkpoints](#screenshot-checkpoints)
- [Notification Tests](#notification-tests)
- [Guided Tour Project](#guided-tour-project)
- [Database Test Runner](#database-test-runner)
- [Holder Tests](#holder-tests)

## Commands

Run `npm run check`, `npm test`, `npm run test:db`, then build and run `npm run test:e2e`. Run `npm run test:standalone` after packaging changes. Public CI uses no secrets, read-only permissions and Actions pinned to a commit. Any future live automation may run only reviewed code, never fork code with credentials.

## What the Tests Cover

- Unit tests: product authority, saved reviews that cannot change, exact precision, state transitions and retry identity.
- OIDC tests: locally signed tokens and HTTPS fetch doubles that reject a wrong signature, issuer, audience, nonce or expiry.
- HTTP tests: ephemeral ports, cookie uniqueness, origin and CSRF checks, strict input, response redaction, resource scope, duplicate retries and logout denial.
- PostgreSQL tests: migrations run once and again, encrypted reads after restart, locks across instances, checkpoints that survive failure, deleted records that stay deleted, expiry and cleanup, and key rotation.
- Webhook inbox tests: tampering and size limits, deduplication, rollback of failed processing and concurrent or restarted workers.
- Browser tests: bundled headless Chromium on their own port (default 3446, override with `E2E_PORT=4446`), state-based waits, no retries until green, desktop and 390px layouts, keyboard use and axe. They block external requests and save ignored synthetic screenshots.

If Docker or a browser is unavailable, report the suite as failed or not run, never as passed.

The preview is in memory. No deterministic test covers real staff or member registration, owner signatures, devices, funding, on-chain supply, settlement or fresh-account setup. `npm run test:live` exits 2 and points to the optional checklist.

The [preview walkthrough](experience.md) maps the guided flow, inline validation, role handoffs, dialog focus and failure messages. `tests/e2e/experience.spec.ts` adds interaction checks. Failure injection only aborts requests or returns an explicit error; it never fakes a successful upstream action.

## Screenshot Checkpoints

Main browser journeys save named synthetic checkpoints under each test's `test-results/.../steps/` and attach the PNGs to the Playwright results: welcome and workspace, review, independent approvals where they apply, confirmed outcome or receipt, and logout. Failure capture is limited to synthetic loopback pages. The output is ignored by Git and replaced by the next run. No provider sign-in, token, credential, cookie or real signing image belongs in public artifacts.

## Notification Tests

`tests/e2e/feedback.spec.ts` checks errors that stay visible after scrolling, safe support details, Escape and focus, dismissal, single-attempt failures and mobile errors above native dialog backdrops. Notification timing uses a controlled browser clock, and injected responses are explicit failures.

## Guided Tour Project

The `guided-tour` project starts its own fixture server. `E2E_TOUR_PORT` defaults to `E2E_PORT + 100` (4546 with 4446). Both ports must be free and different; no server is reused or stopped. Build, then run `E2E_PORT=4446 npm run test:e2e` for both projects. `tests/e2e/tour.spec.ts` covers the full process, role handoffs and synthetic results using the real TourKit controls, plus opt-in, Back and arrow keys, Escape and focus, mobile and reduced-motion layout, missing targets and no changes from tour controls.

The staff app's [resource requests](request-receipts.md) have their own RS test IDs.

## Database Test Runner

The PostgreSQL runner uses a private tmpfs data directory to keep test data off shared Docker disk. WAL, `fsync` and synchronous commits stay on, and the tests check those settings. This tests real transactions, locks and persistence across restarts of the app, not host power loss. Your app's own database is not touched.

Pass a Vitest filter with `npm run test:db -- tests/integration/workforce-runtime.test.ts -t RS16`; only the test container is stopped. `WORKFORCE_TEST_DIAGNOSTICS=1` adds synthetic route, status and timing output, without callback queries, tokens or request bodies.

## Holder Tests

The [holder guide](holder-integration.md#tests) lists the holder unit, PostgreSQL and browser commands with their HT test IDs. The holder database runner uses its own container, and its browser configuration uses port 6746 and blocks external requests. These tests use test doubles.
