# Optional Live Testing

Live tests against real Auth0 or Cognito applications and an XKOVA sandbox are optional maintenance checks. They are not part of public CI and do not block a release. Contributor and fork tests stay credential-free. Run live tests only on reviewed code, with your own provider applications, test users and XKOVA sandbox.

Rerun the affected journeys when a change may affect provider setup, SDK or API contracts, sessions, permissions, persistence, signing or token behavior. `npm run test:live` runs no live driver; it prints a pointer to this page and exits 2.

## Contents

- [What a Complete Journey Covers](#what-a-complete-journey-covers)
- [Procedure](#procedure)
- [Screenshots and Results](#screenshots-and-results)

## What a Complete Journey Covers

1. Sign-in with Auth0 and with Cognito: callback, issuer, subject, tenant and application binding, session refresh and expiry, refusal of the wrong identity, role, resource or replay, and logout followed by denied access. Sign-in alone does not complete this step.
2. The token issuer journey: staff admission, Control Safe and token creation with Console assignment and a new sign-in, registry attachment signed and confirmed, allowlist and mint with independent owner signatures, a separate holder sign-in and hosted transfer signature, relay with a confirmed operation and transaction hash, then pause and resume with restriction checks.
3. Targeted checks for each other control, such as access-list removal and the creation and governance requests in [resource requests](request-receipts.md). Keep staff, holder and relay authority separate, and check the threshold and the refusal of wrong recipients and paused transfers.
4. Check XKOVA-reported state, real signatures, transaction receipts and indexed state where they apply. Pending acknowledgments, test doubles and preview screenshots do not count.

Staff and holder providers can be combined four ways (Auth0 or Cognito for each). Run a combination when it covers a distinct path, such as Auth0 holder wallet setup or the separation of staff and holder trust.

## Procedure

1. Record the commit, lockfile, runtime and SDK versions.
2. Use a dedicated sandbox and test users. Keep other applications and personal accounts separate, and check free-tier quotas before adding users.
3. Follow [Console setup](setup-xkova-console.md), the [Auth0](providers/auth0.md), [Cognito](providers/cognito.md) or [other OIDC](providers/oidc.md) guide and [configuration](configuration.md). Keep registration values in private files.
4. Run the ordinary test suites first.
5. Use the provider's normal sign-in pages and the app's own server session. Check denial for other users, refresh, reload and logout.
6. Complete the journey and targeted checks with the exact review, fresh sign-in, hosted signing and XKOVA-reported results. Reconcile any unknown operation before another change. Never fill a live failure with preview fixtures.
7. Never copy sessions, proofs or operations between environments. Keep idempotency records; do not reset state to make a check pass.

## Screenshots and Results

Mask inputs and identifying text in screenshots. Leave out one-time codes, recovery codes, passkey or QR enrollment and secrets. Keep browser traces and videos off around sign-in. Store credentials and live artifacts outside this repository with owner-only permissions.

Record pass, fail, blocked or not run for each capability. Sign-in, wallet access, fresh authorization, signing and settlement are separate results. A virtual WebAuthn authenticator does not stand in for a physical device.
