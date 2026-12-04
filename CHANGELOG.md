# Changelog

## 0.1.0-preview.1: unreleased

- Remove built-in API hosts other than the public sandbox. The API allowlist names only `https://sandbox-api.xkova.com`; `XKOVA_ALLOWED_API_ORIGINS` adds exact origins for another XKOVA installation and `XKOVA_SIGNING_ORIGIN` (default `https://sign.xkova.com`) sets the hosted signing page, returned to the browser by the runtime endpoint.
- Replace internal planning and evidence records with public contributor documentation.
- Override `ws` to `8.23.0` (GHSA-37g9-w4hg-h9qr, reached through `viem`); `npm audit` reports 0 vulnerabilities. `viem` is unchanged.
- Pin public server SDK alpha.19. The workforce sandbox requires the Control Safe owners to sign the access-registry attachment (`set_policy`) before mint is offered, shows `tokenization_safe_nonce_blocked` as a named blocked state without retrying, and explains `tokenization_symbol_reserved` on deploy. Holder and workforce sessions adopt the SDK refresh ceiling, validation outside the exclusive store section and the terminal-session predicate. Holder transfers gate on the selected chain's wallet readiness. Em dashes were removed from UI strings and docs. Live compatibility remains unverified.

- Pin public server SDK alpha.8 and add an unmounted workforce BFF composition with verified subject/registration binding, encrypted stores, explicit resource reads and real PostgreSQL recovery tests. Live setup/signing remain incomplete.
- Preserve complete OIDC callbacks including RFC 9207 issuer/state validation; retain only verified standard assurance metadata.

- Add exact-pinned TourKit React 0.2.0 full-process guides with state-aware chapters, explicit action handoffs, pause/resume/end, native-modal focus and complete guided browser journeys.

- Add viewport toasts for requests, errors, refreshes and result changes, including inside modals; add safe detail dialogs and keep input/role scope intact.

- Pin server SDK alpha.7 in the API workspace and lockfile.

- Move continuation after the workspace/review, keep progress above it, and explain the demo/roles/key concepts in a sidebar guide that collapses on phones.

- Use Title Case for headings/actions; fix saved-record and recommended-role hover colors, add pressed/disabled/focus palettes, clearer field borders and semantic confirmation/status colors, with rendered contrast regressions.

- Add a guided preview, explanatory role cards and role switching, exact-amount feedback, status explanations, optional technical/scenario details and keyboard-friendly dialogs; expand browser regressions.

- Add standalone TAMS demo token issuer preview: Synthetic deployment → confirmed allowlist → two-owner mint → holder-controlled transfer → pause/resume restrictions.
- Add scoped roles/cookies, strict schemas, immutable intents, exact amounts, idempotency and explicit unresolved states.
- Add encrypted PostgreSQL/inbox foundations, signed OIDC doubles, HTTP tests, Chromium/axe journeys, no-secret CI and independent extraction checks.
- Document actual SDK limitations, Console/provider/signer prerequisites and pending live gates. Production unsupported.
