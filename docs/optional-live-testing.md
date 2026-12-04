# Optional Live Testing

Live checks against real Auth0 or Cognito applications and an XKOVA sandbox are optional maintenance checks. They are not part of public CI and never a release gate. Ordinary contributor and fork tests stay credential-free. Run live checks only on reviewed code, with your own provider applications, test identities and XKOVA sandbox.

Rerun the affected journeys when a change may affect provider setup, SDK or API contracts, sessions, permissions, persistence, signing or token behavior. `npm run test:live` does not run a live driver; it prints a pointer to this page and exits 2.

## What a Complete Journey Covers

1. Both Auth0 and Cognito: real sign-in and callback, exact issuer, subject, tenant and application binding, session refresh and expiry, wrong-identity, role, resource and replay refusals, and logout followed by protected denial. A provider sign-in alone does not complete this step.
2. The token issuer happy path: workforce admission, Control Safe and token creation with normal Console assignment and a new sign-in, access-registry attachment signed and confirmed, allowlist and mint with independent owner signatures, a separate holder sign-in and hosted transfer signature, relay with a confirmed operation and transaction evidence, then pause and resume with restriction checks.
3. Targeted checks for every other advertised control, such as access-list removal and the creation and governance requests in [resource requests](request-receipts.md). Keep staff, holder and relay authority separate, and check quorum and wrong-recipient or paused-transfer refusals.
4. Assert authoritative XKOVA state, genuine signatures, transaction receipts and indexed state where applicable. Pending acknowledgments, test doubles and synthetic preview screenshots are not live evidence.

Workforce and holder providers can be combined in four ways (Auth0 or Cognito for each). Run a combination when it covers a distinct branch, such as Auth0 holder wallet admission or workforce and holder trust separation.

## Procedure

1. Record the commit, lockfile, runtime and SDK versions.
2. Use a dedicated sandbox and test identities. Keep other applications and personal accounts isolated, and check free-tier quotas before adding actors.
3. Follow [Console setup](setup-xkova-console.md), the [Auth0](providers/auth0.md) or [Cognito](providers/cognito.md) recipe and [configuration](configuration.md). Keep registration values in private files.
4. Run the ordinary test suites first.
5. Use the normal hosted provider screens and the application's own BFF session. Exercise other-actor denial, refresh, reload and logout.
6. Complete the journey and targeted checks with exact review, fresh authorization, hosted signing and authoritative results. Reconcile any unknown operation before another mutation. Never fill a live failure with preview fixtures.
7. Never copy sessions, proofs or operations between environments. Preserve idempotency records; do not reset state to make a check pass.

## Screenshots and Results

Mask inputs and identifying text in screenshots. Omit one-time codes, recovery codes, passkey or QR enrollment and secrets. Keep browser traces and videos disabled around authentication. Store credentials and live artifacts outside this repository with owner-only permissions. Record pass, fail, blocked or not run for each capability; sign-in, wallet access, fresh authorization, signing and settlement are separate results. Virtual WebAuthn does not certify physical devices.
