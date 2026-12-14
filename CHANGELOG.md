# Changelog

## 0.1.0-preview.2 (December 13, 2026)

### Release Highlights

- Pin the server SDK to `0.1.0-alpha.24`. Alpha.24 adds an optional verified sign-in email to member enrollment. The starter does not send it, so enrollment is unchanged.
- Give the staff application key the Staff Applications (`workforce_auth`), Tokens (`token`) and Treasury (`treasury`) scopes, and register the staff application with the `token` and `treasury` product scopes. XKOVA now refuses to register a staff application whose key lacks one of its product scopes, and a staff session receives only the product scopes that both the application and its key carry. The README, Console setup guide and workforce integration guide name each scope.

## 0.1.0-preview.1 (December 6, 2026)

### Release Highlights

- Pin the server SDK to `0.1.0-alpha.23`.
- Use the token’s published admin Safe and access-registry attachment state. Use the SDK for the Safe queue, cancelled-operation recovery and read-only token operation access.
- Verify Cognito workforce sign-in and the staff wallet and workspace reads in the public sandbox.

### Earlier Preview Changes

- Use Node.js 26.14.0 with its bundled npm 11.21.3 and Node.js 26 type definitions.
- Update `viem` to 2.58.10 for Safe typed-data digest checks. Override `ws` to 8.23.1 (GHSA-37g9-w4hg-h9qr, reached through `viem`); `npm audit` reports 0 vulnerabilities.
- Add a Bring Your Own Sign-On section to the README covering staff and holder sign-in, provider settings and XKOVA Console registration. Add a guide for other OIDC providers and correct the Auth0 and Cognito guides to the routes and settings in the code. Rewrite the public docs in plain language.
- Add an `oidc` provider ID for staff and holder sign-in, alongside `auth0` and `cognito`, for any other OpenID Connect provider. The holder provider list now holds one to three records. The `oidc` ID is tested only with a simulated provider.
- Remove built-in API hosts other than the public sandbox. The API allowlist names only `https://sandbox-api.xkova.com`; `XKOVA_ALLOWED_API_ORIGINS` adds exact origins for another XKOVA installation, and `XKOVA_SIGNING_ORIGIN` (default `https://sign.xkova.com`) sets the hosted signing page, returned to the browser by the runtime endpoint.
- Replace internal planning records with public contributor documentation.
- Update dependencies to the latest release in their current major version, including NestJS 12.6.3, Vite 8.4.1, Playwright 1.65.2, openid-client 6.9.1 and jose 6.2.19. TypeScript stays on 5.9.3.
- Update the CI actions to `actions/checkout` 7.0.1 and `actions/setup-node` 7.1.0, pinned by commit.
- Pin public server SDK alpha.19. The staff app requires the Control Safe owners to sign the access-registry attachment (`set_policy`) before mint is offered, shows `tokenization_safe_nonce_blocked` as a named blocked state without retrying, and explains `tokenization_symbol_reserved` on deploy. Holder and staff sessions use the SDK refresh ceiling, session checks outside the store lock and the terminal-session check. Holder transfers use the selected chain's wallet readiness. Em dashes were removed from UI strings and docs.
- Pin public server SDK alpha.8 and add a staff app composition with verified subject and registration binding, encrypted stores, explicit resource reads and PostgreSQL recovery tests.
- Keep complete OIDC callbacks, including RFC 9207 issuer and state validation; keep only verified standard assurance claims.
- Add exact-pinned TourKit React 0.2.0 guided tours with state-aware chapters, explicit action handoffs, pause, resume and end, native dialog focus and full guided browser journeys.
- Add viewport toasts for requests, errors, refreshes and result changes, including inside dialogs; add safe detail dialogs and keep input and role scope intact.
- Pin server SDK alpha.7 in the API workspace and lockfile.
- Move the continue action after the workspace and review, keep progress above it, and explain the demo, roles and key concepts in a sidebar that collapses on phones.
- Use Title Case for headings and actions; fix saved-record and role-card hover colors, add pressed, disabled and focus palettes, clearer field borders and status colors, with contrast tests.
- Add a guided preview, role cards and role switching, amount feedback, status explanations, optional technical and scenario details and keyboard-friendly dialogs; expand browser tests.
- Add the standalone TAMS demo token issuer preview: synthetic deployment, confirmed allowlist, two-owner mint, holder transfer, then pause and resume restrictions.
- Add scoped roles and cookies, strict schemas, saved requests, exact amounts, idempotency and explicit unresolved states.
- Add encrypted PostgreSQL and inbox foundations, signed OIDC test doubles, HTTP tests, Chromium and axe journeys, CI without secrets and independent folder checks.
- Document SDK limitations and Console, provider and signer prerequisites. Production use is not supported.
