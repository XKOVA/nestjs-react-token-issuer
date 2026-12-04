# XKOVA TAMS Demo Token Issuer Starter

Standalone NestJS + React/Vite, strict TypeScript, JSDoc, shared runtime schemas and public credential-free tests.

**Status: preview release.** It contains a runnable synthetic preview plus separate workforce and holder sandbox applications that use the public server SDK and XKOVA-hosted wallet setup and signing. The sandbox needs your own explicit private configuration. Its [resource request workflow](docs/request-receipts.md) covers bounded creation and governance requests with durable reservation and receipt recovery. See [workforce setup and code paths](docs/workforce-integration.md) and [compatibility](docs/compatibility.md) for what is verified. Production use is not supported.

## Tested Versions

Node 22.23.4, npm 10.9.9 and public server SDK `@xkova/sdk@0.1.0-alpha.19` (exact pin; no browser SDK dependency). Full versions are in [compatibility](docs/compatibility.md).

## Token Build Order in the Workforce Sandbox

After a deploy with an access registry, XKOVA builds the registry attachment operation (`set_policy`, shown as **Attach Access Registry**). The Control Safe owners sign it through the same hosted signing flow as any other operation. Mint is not offered or attempted until XKOVA reports that attachment `confirmed`. XKOVA refuses a token build behind an unsigned operation or unexecuted treasury transfer on the same Safe (`tokenization_safe_nonce_blocked`); the workspace then shows **Token Operation Blocked** with the named entries and never retries. See [workforce integration](docs/workforce-integration.md#access-registry-attachment-before-mint).

## Run locally

Use Node **22.23.4**, npm **10.9.9** and OpenSSL with `-addext`. Docker is needed only for database tests.

```sh
npm ci --ignore-scripts
npm run preview
```

Open [https://localhost:3446](https://localhost:3446). The generated localhost certificate is self-signed; accept its local warning or use your own trusted certificate at `.local/tls/cert.pem` and `.local/tls/key.pem`. No trust store is changed. This app has its own cookie name and port; it can coexist with the other starters. Port 3446 must be free; never stop someone else's application.

1. Issuer Admin deploys Demo Credits with the preconfigured synthetic admin Safe.
2. Prepare an allowlist change for Alice. Owner One and Owner Two each simulate their own approval; Issuer Admin submits.
3. Prepare a mint; repeat the two-owner sequence. Supply changes only after fixture confirmation.
4. Allow Bob, then **Continue as Alice** to simulate spending only Alice’s balance. Charlie stays restricted.
5. Issuer Admin prepares pause/resume with the same independent approvals; confirmed pause blocks holder transfers.

Synthetic deployment → confirmed allowlist → two-owner mint → holder-controlled transfer → pause/resume restrictions. All addresses, balances, approvals, state transitions and receipts are fixtures. No keys, real signatures or upstream calls exist in preview. State is in memory and resets on restart. Preview refuses inherited provider/XKOVA configuration; use a clean environment. No `.env` (including a parent's) is automatically loaded.

**Start Guided Tour** spotlights each task, then returns control to you before an action; it continues through the saved outcome and role handoffs. You can pause, resume or end it. The guided walkthrough explains the next role and action, validates amount precision, and distinguishes pending, unresolved and confirmed outcomes. **Switch Demo Role** preserves saved records; advanced roles/scenarios and technical IDs are available on demand. Actions and outcomes show viewport toasts; errors offer modal details without requiring a scroll to the top. See the [interactive walkthrough and UI maintenance guide](docs/experience.md).

## Commands

| Command                             | Purpose                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `npm run dev`                       | Watch contract/API/UI builds; refresh browser manually                      |
| `npm run start:holder`              | Start the separately configured holder BFF; see holder guide                |
| `npm run build`                     | Build all local workspaces and browser notices                              |
| `npm run check`                     | Build, source/test types, formatting, source/bundle/link and license checks |
| `npm test`                          | Domain, signed OIDC-double and actual local HTTP tests                      |
| `npm run test:db`                   | Real isolated PostgreSQL tests, never a shared DB                           |
| `npx playwright install chromium`   | Install bundled test browser                                                |
| `npm run test:e2e`                  | Own HTTPS server, Chromium journeys, keyboard/narrow layout and axe         |
| `npm run test:standalone`           | Independent copied-folder install/check/build/test                          |
| `npm run test:live`                 | Print the optional live checklist pointer; exits 2 (no live driver)         |
| `npm run format`                    | Format code/docs                                                            |
| `npm run licenses` / `npm run sbom` | Check locked licenses / generate ignored CycloneDX inventory                |

Build before browser tests. Browser tests also own a fresh tour server on `E2E_TOUR_PORT` (default `E2E_PORT + 100`); both ports must be free. If the preview is already running, use `E2E_PORT=4446 npm run test:e2e` for a separate test server; occupied ports are never stopped or reused. Ordinary tests require no accounts, AWS credentials or service secrets. Each folder owns its manifests/lockfile, CI, migrations, source, tests and documentation; no sibling/parent runtime dependency exists.

## Code and setup

- [Holder member sandbox, setup and transfer/signing boundary](docs/holder-integration.md)
- [Architecture and code paths](docs/architecture.md), [configuration](docs/configuration.md), [testing/evidence](docs/testing.md)
- [Console setup and explicit incomplete gates](docs/setup-xkova-console.md)
- [Auth0 recipe](docs/providers/auth0.md), [Cognito recipe](docs/providers/cognito.md), [signer boundaries](docs/signers.md)
- [Troubleshooting](docs/troubleshooting.md), [AGENTS](AGENTS.md), [contributing](CONTRIBUTING.md), [security](SECURITY.md)
- [Compatibility](docs/compatibility.md), [SDK usage](docs/sdk-usage.md), [optional live testing](docs/optional-live-testing.md), [changelog](CHANGELOG.md)

Requests are documented at [local OpenAPI](https://localhost:3446/api/openapi.json); strict shared schemas define browser projections. `/health/live` and `/health/ready` identify preview and ephemeral persistence.

License: [Apache-2.0](LICENSE), matching public `@xkova/sdk@0.1.0-alpha.19`. [Dependency attribution](NOTICE.md). Maintainer: XKOVA Developer Experience (developers@xkova.com); report security issues to security@xkova.com.

The workforce sandbox is described in [workforce integration](docs/workforce-integration.md). Preview does not import it. `npm run start:sandbox` starts the separate explicitly configured HTTPS application.

See [dependency advisories](docs/dependency-advisories.md) and [dependency licenses](docs/dependency-licenses.md) for the current dependency review.

Feedback uses exact-pinned Sonner: routine navigation/refresh stays quiet, meaningful requests and outcomes have compact viewport notices, and errors offer dismissible safe details. See [UI maintenance](docs/experience.md#notifications-and-information-dialogs).

See [SDK Usage](docs/sdk-usage.md) for the current SDK boundaries and reviewed integration paths.
