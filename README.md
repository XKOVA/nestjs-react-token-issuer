# XKOVA TAMS Demo Token Issuer Starter

This starter shows how to issue and manage a token with XKOVA. Staff deploy a token through a Control Safe, allowlist holders, mint, and pause or resume transfers. A holder then signs a gasless transfer of their own balance. It is a NestJS and React (Vite) application in strict TypeScript, with a synthetic preview that runs without any account.

Status: Preview release. Production use is not supported.

## Contents

- [Bring Your Own Sign-On](#bring-your-own-sign-on)
- [Explore Without an Account](#explore-without-an-account)
- [Token Build Order](#token-build-order)
- [Tested Versions](#tested-versions)
- [Commands](#commands)
- [Documentation](#documentation)
- [License and Support](#license-and-support)

## Bring Your Own Sign-On

This starter is an XKOVA integration behind your own identity provider: Auth0, Amazon Cognito or any other OIDC provider.

Status: Tested with Auth0 and Amazon Cognito against an XKOVA sandbox environment on Avalanche Fuji. Other OIDC providers use the `oidc` provider ID, which is covered by automated tests with a simulated provider only. Okta, Microsoft Entra ID and other real providers are not tested.

### How Sign-On Works

The starter has two sandbox applications, each with its own server and sign-in:

- **Staff (workforce) app**, `npm run start:sandbox`: issuer staff and Control Safe owners deploy, allowlist, mint and pause.
- **Holder (member) app**, `npm run start:holder`: a token holder signs a transfer of their own balance.

Both follow the same flow:

1. Your provider signs the user in and returns an authorization code to the starter server.
2. The starter server exchanges the code for an ID token, verifies it and exchanges it for an XKOVA session (a staff session or a member session). The browser receives only an opaque cookie.
3. Wallet setup and signing happen on XKOVA-hosted pages, opened from the app.
4. The starter server reads verified results, such as operation status and transaction hashes, through the XKOVA API.

```mermaid
flowchart LR
  B[Browser] -->|sign in| P[Your OIDC provider]
  P -->|authorization code| S[Starter server]
  S -->|ID token| X[XKOVA API]
  X -->|staff or member session| S
  B -->|wallet setup and signing| H[XKOVA-hosted signing page]
  S -->|verified results| X
```

Staff also complete a fresh sign-in with the provider before each action that needs it, such as submitting a signature. The holder app has no fresh sign-in step; the holder signs on the XKOVA-hosted page.

### What You Configure in Your Provider

Create one confidential web application per app and provider.

| Setting                       | Staff app                                                | Holder app                                               |
| ----------------------------- | -------------------------------------------------------- | -------------------------------------------------------- |
| Application type              | Confidential web application with a client secret        | Confidential web application with a client secret        |
| Grant                         | Authorization code with S256 PKCE                        | Authorization code with S256 PKCE                        |
| Scopes                        | `openid email profile`                                   | `openid email profile`                                   |
| Token endpoint authentication | Client secret in the request body (`client_secret_post`) | Client secret in the request body (`client_secret_post`) |
| ID token signing              | RS256                                                    | RS256                                                    |
| Sign-in callback              | `https://localhost:5446/api/workforce/login/callback`    | `https://localhost:5646/api/auth/PROVIDER/callback`      |
| Fresh authorization callback  | `https://localhost:5446/api/workforce/action/callback`   | Not used                                                 |

The staff app origin comes from `APP_ORIGIN`; `https://localhost:5446` is the documented default. The holder app origin is fixed at `https://localhost:5646`.

Both apps accept the provider IDs `auth0`, `cognito` and `oidc`. Use `oidc` for any other OIDC provider; its sign-in button reads "Single Sign-On". In the holder app, `PROVIDER` in the callback is the provider ID, for example `https://localhost:5646/api/auth/oidc/callback`. The staff app callbacks are the same for every provider ID.

### What You Configure in the XKOVA Console

Staff app:

- A staff application in **Settings → Staff Applications** with the `token` and `treasury` product scopes, the provider issuer, client ID as audience, JWKS URI, RS256, authorization endpoint, the exact origin and both callbacks. Its login policy must use a maximum authentication age of 300 seconds and no login ACR requirement.
- Each staff member's provider subject admitted to an active staff identity, with the minimum roles and explicit vault and token grants.
- A sandbox API key (`xkv_test_`) with the `workforce_auth`, `token` and `treasury` scopes, and the application's workforce selector (`xkova_wf_`).

Holder app:

- One Member Authentication application per provider, with the provider issuer, client ID as audience, JWKS URI, provider namespace, RS256 as the only algorithm and `authorization_nonce` proof binding. Register the origin `https://localhost:5646` and the sign-in callback with purpose `authorization_result`.
- That application's publishable key and its sandbox API key (`xkv_test_`).
- A separate sandbox API key for relaying token transfers, with a token role such as `tokenize_minter`.

Both apps check these registrations at startup or sign-in and refuse to run when they differ from the private configuration. Full steps are in [Console setup](docs/setup-xkova-console.md), [workforce integration](docs/workforce-integration.md) and [holder integration](docs/holder-integration.md).

### Provider Guides

- [Auth0](docs/providers/auth0.md)
- [Amazon Cognito](docs/providers/cognito.md)
- [Other OIDC providers](docs/providers/oidc.md)

## Explore Without an Account

The synthetic preview shows the full journey with fixture data. It needs no provider, XKOVA account or keys.

Use Node 26.14.0, npm 11.21.3 and OpenSSL with `-addext`. Docker is needed only for database tests.

```sh
npm ci --ignore-scripts
npm run preview
```

Open [https://localhost:3446](https://localhost:3446). The generated localhost certificate is self-signed; accept the browser warning or place your own trusted certificate at `.local/tls/cert.pem` and `.local/tls/key.pem`. No trust store is changed. Port 3446 must be free. The app uses its own cookie name and port, so it can run alongside the other starters.

1. Issuer Admin deploys Demo Credits with the preconfigured synthetic admin Safe.
2. Issuer Admin prepares an allowlist change for Alice. Owner One and Owner Two each simulate an approval, then Issuer Admin submits.
3. Issuer Admin prepares a mint and the two owners approve it. Supply changes only after the fixture confirms it.
4. Issuer Admin allows Bob, then **Continue as Alice** transfers from Alice's own balance. Charlie stays restricted.
5. Issuer Admin prepares a pause and a resume, each with two owner approvals. A confirmed pause blocks holder transfers.

All addresses, balances, approvals and receipts are fixtures. The preview has no keys, real signatures or XKOVA calls. State is held in memory and resets on restart. The preview refuses provider and XKOVA settings in its environment and does not load any `.env` file.

**Start Guided Tour** highlights each task and hands control back to you before every action. You can pause, resume or end it. **Switch Demo Role** changes the fixture role and keeps saved records. See the [preview walkthrough](docs/experience.md).

## Token Build Order

After a deploy with an access registry, XKOVA builds the registry attachment operation (`set_policy`, shown as **Attach Access Registry**). The Control Safe owners sign it through the same hosted signing flow as any other operation. The app offers mint once the token read reports `access_registry_attachment.state` as `attached`.

XKOVA refuses a token build while an unsigned operation or unexecuted treasury transfer holds an earlier nonce on the same Safe (`tokenization_safe_nonce_blocked`). The workspace then shows **Token Operation Blocked** with the named entries and does not retry. See [workforce integration](docs/workforce-integration.md#access-registry-attachment-before-mint).

## Tested Versions

Node 26.14.0, npm 11.21.3 and the public server SDK `@xkova/sdk@0.1.0-alpha.19` (exact pin). There is no browser SDK dependency. Full versions are in [compatibility](docs/compatibility.md).

## Commands

| Command                             | Purpose                                                               |
| ----------------------------------- | --------------------------------------------------------------------- |
| `npm run preview`                   | Build and run the synthetic preview at `https://localhost:3446`       |
| `npm run dev`                       | Watch contract, API and UI builds; refresh the browser manually       |
| `npm run start:sandbox`             | Start the staff app; needs private configuration                      |
| `npm run start:holder`              | Start the holder app; needs private configuration                     |
| `npm run build`                     | Build all workspaces and browser notices                              |
| `npm run check`                     | Build, type checks, formatting, source and link checks, license check |
| `npm test`                          | Unit, signed OIDC test double and local HTTP tests                    |
| `npm run test:db`                   | PostgreSQL tests in a temporary Docker container                      |
| `npx playwright install chromium`   | Install the bundled test browser                                      |
| `npm run test:e2e`                  | Chromium journeys, keyboard, narrow layout and axe checks             |
| `npm run test:standalone`           | Install, check, build and test a copied folder                        |
| `npm run test:live`                 | Print a pointer to the optional live checklist and exit 2             |
| `npm run format`                    | Format code and docs                                                  |
| `npm run licenses` / `npm run sbom` | Check locked licenses / generate an ignored CycloneDX inventory       |

Build before browser tests. Browser tests start their own servers on `E2E_PORT` and `E2E_TOUR_PORT` (default `E2E_PORT + 100`); both ports must be free. If the preview is running, use `E2E_PORT=4446 npm run test:e2e`. Tests never stop or reuse a running server. Ordinary tests need no accounts or service credentials.

This folder has its own manifests, lockfile, CI, migrations, source, tests and documentation, and does not depend on a parent or sibling folder.

## Documentation

Setup:

- [Console setup](docs/setup-xkova-console.md)
- [Workforce integration](docs/workforce-integration.md)
- [Holder integration](docs/holder-integration.md)
- [Configuration](docs/configuration.md)
- [Troubleshooting](docs/troubleshooting.md)

Design and code:

- [Architecture](docs/architecture.md)
- [SDK usage](docs/sdk-usage.md)
- [Resource requests](docs/request-receipts.md)
- [Workforce webhooks](docs/workforce-webhooks.md)
- [Signer boundaries](docs/signers.md)
- [Preview walkthrough](docs/experience.md)

Testing and maintenance:

- [Testing](docs/testing.md)
- [Optional live testing](docs/optional-live-testing.md)
- [Compatibility](docs/compatibility.md)
- [Dependency advisories](docs/dependency-advisories.md)
- [Dependency licenses](docs/dependency-licenses.md)
- [Contributing](CONTRIBUTING.md)
- [Changelog](CHANGELOG.md)

The running preview publishes its request schema at `https://localhost:3446/api/openapi.json`. `/health/live` and `/health/ready` report the mode and persistence.

## License and Support

License: [Apache-2.0](LICENSE), the same license as `@xkova/sdk@0.1.0-alpha.19`. See [dependency attribution](NOTICE.md).

Maintainer: XKOVA Developer Experience (developers@xkova.com). Report security issues to security@xkova.com; see [SECURITY](SECURITY.md).
