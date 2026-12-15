# Workforce Integration

The staff (workforce) app is a NestJS server and React page that issuer staff and Control Safe owners use to deploy, allowlist, mint and pause a token. It uses the public server SDK `@xkova/sdk@0.1.0-alpha.19`. Wallet setup and signing happen on XKOVA-hosted pages. The synthetic preview does not use this app.

Status: Tested with Auth0 and Amazon Cognito against an XKOVA sandbox environment on Avalanche Fuji. Local tests use provider and API test doubles.

## Contents

- [Run Modes](#run-modes)
- [Console and Provider Setup](#console-and-provider-setup)
- [Start the App](#start-the-app)
- [Registration File Fields](#registration-file-fields)
- [Code and Routes](#code-and-routes)
- [Waiting for Staff Wallet Provisioning](#waiting-for-staff-wallet-provisioning)
- [Signing and Financial Rules](#signing-and-financial-rules)
- [Existing Resources and Creation](#existing-resources-and-creation)
- [Access Registry Attachment Before Mint](#access-registry-attachment-before-mint)
- [Creation and Governance Requests](#creation-and-governance-requests)
- [Tests and Distribution](#tests-and-distribution)

## Run Modes

`npm run preview` runs the credential-free synthetic app. `npm run start:sandbox` runs the built staff app with private configuration. Neither falls back to the other. The staff app refuses production API origins and keys, and resources outside the configured test chains.

## Console and Provider Setup

In **Settings → Staff Applications** in your XKOVA sandbox, an administrator registers:

- The provider issuer, client ID as audience, JWKS URI, RS256 and authorization endpoint.
- The exact origin and both callbacks.
- A login policy with a maximum authentication age of 300 seconds and no login ACR requirement.
- The `token` and `treasury` product scopes. Staff read their assigned admin Safe through the treasury scope.
- A dedicated sandbox API key with the `workforce_auth`, `token` and `treasury` scopes, without wildcards. XKOVA refuses a registration whose key lacks a product scope the application uses.

The administrator then admits each provider subject to an active staff identity with narrowed roles and explicit vault and token IDs. The app cannot register or admit itself, infer authority from email or groups, or reuse a Console or member session. Registrations cannot be edited: to change one, create a replacement and revoke the old one.

Register these callbacks with both the provider and XKOVA, for the origin you use:

- `https://localhost:5446/api/workforce/login/callback`
- `https://localhost:5446/api/workforce/action/callback`

Create a confidential provider application with the authorization code grant, S256 PKCE and the `openid email profile` scopes. The client secret stays on the server. The signed `acr`, `amr` and authentication time must satisfy the registered action policy. Check the claims your provider actually issues before you enable that policy. See the [Auth0](providers/auth0.md), [Cognito](providers/cognito.md) and [other OIDC](providers/oidc.md) guides.

## Start the App

1. Copy `config/workforce.example.json` to the ignored `.local/workforce.json`, replace every placeholder with the values from your registration, and restrict the file to its owner.
2. Start your own PostgreSQL instance and run `DATABASE_URL=... npm run db:migrate`.
3. Run `npm run cert && npm run build` to build and create a localhost certificate, or use your own.
4. Set the variables below in your shell or secret manager, then run `npm run start:sandbox`. No `.env` file is loaded.

| Variable                               | Value                                                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `APP_MODE`                             | `sandbox`                                                                                                                    |
| `APP_ORIGIN`, `PORT`                   | Matching HTTPS origin and free port, for example `https://localhost:5446` and `5446`                                         |
| `XKOVA_API_URL`                        | `https://sandbox-api.xkova.com`, or an origin listed in `XKOVA_ALLOWED_API_ORIGINS`; no `/v1` suffix                         |
| `XKOVA_ALLOWED_API_ORIGINS`            | Optional; exact `https://` origins of another XKOVA installation from your XKOVA contact ([configuration](configuration.md)) |
| `XKOVA_SIGNING_ORIGIN`                 | Optional; hosted signing origin, default `https://sign.xkova.com`                                                            |
| `WORKFORCE_CONFIG_FILE`                | `.local/workforce.json`; private, never browser configuration                                                                |
| `DATABASE_URL`                         | Dedicated migrated PostgreSQL connection; secret                                                                             |
| `RECORD_ENCRYPTION_KEY`, `CSRF_SECRET` | Two independent random 32-byte keys as 64 lowercase hex characters; secrets                                                  |
| `TLS_KEY_FILE`, `TLS_CERT_FILE`        | Owner-only TLS files, for example `.local/tls/key.pem` and `.local/tls/cert.pem`                                             |

The app listens on `127.0.0.1` and fails if the port is in use. Use a different port from the preview. Startup checks the configuration, the database and provider discovery. `/health/ready` reports that configuration was validated; it does not test sign-in or signing.

## Registration File Fields

| Field                                                           | Source and use                                                                                                                                             |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`                                                      | `auth0`, `cognito` or `oidc` (any other OIDC provider); a label for the sign-in button. The callback paths do not change ([other OIDC](providers/oidc.md)) |
| `issuer`, `clientId`, `jwksUri`                                 | Exact provider values, including any issuer trailing slash                                                                                                 |
| `clientSecret`                                                  | Provider client secret; server only                                                                                                                        |
| `apiKey`                                                        | Dedicated sandbox API key beginning `xkv_test_`; secret                                                                                                    |
| `workforceKey`                                                  | Registered `xkova_wf_` selector; identifies the application, grants no human authority                                                                     |
| `applicationId`, `tenantId`, `workspaceId`, `providerNamespace` | Exact values from the registration; never chosen in the browser or inferred from email                                                                     |
| `allowedChainRefs`                                              | Allowed decimal EVM test-chain references, such as `43113`; XKOVA must also report `is_testnet`                                                            |
| `issuerAdminSafeAddress` (optional)                             | Legacy profile field. New configurations use the token read to identify the admin Safe.                                                                    |
| `creationChains` (optional)                                     | Fuji chain UUID, reference `43113` and name from your setup. Empty or absent disables creation ([resource requests](request-receipts.md))                  |
| `actionPolicy` (optional)                                       | `requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` (1 to 300) and a `qualificationReference` label; at least one ACR or AMR value               |
| `webhook` (optional)                                            | Webhook secret and read-only observer key ([workforce webhooks](workforce-webhooks.md))                                                                    |

Public resource descriptors must match the configured chain reference exactly; the app does not normalize prefixes.

The example omits `actionPolicy`, so fresh authorization is refused until you add it. Sign-in supports only an empty login ACR requirement; the app rejects a login policy with ACR values rather than ignore it.

## Code and Routes

| Path                                                  | Responsibility                                                                                                                      |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/sandbox/main.ts`, `config.ts`, `app.ts` | HTTPS startup, configuration, `/api/workforce` routes, origin and CSRF checks, request limits, safe errors, CSP and shutdown        |
| `apps/api/src/auth/oidc.ts`, `workforce.ts`           | Provider discovery and JWKS, RS256 callback checks (state, PKCE, nonce, age), subject and registration binding, sessions and logout |
| `apps/api/src/sandbox/service.ts`                     | Encrypted work records, one-use callbacks, action grants, wallet enrollment, reviews and unresolved-resource fences                 |
| `apps/api/src/sandbox/product.ts`                     | Grant-scoped reads and product operations; Safe typed-data hash, nonce, chain and wallet checks                                     |
| `apps/api/src/persistence/`                           | Encrypted helper stores, PostgreSQL advisory locks and checkpoints                                                                  |
| `packages/contracts/src/workforce.ts`                 | Shared review and admission schemas                                                                                                 |
| `apps/web/src/sandbox/`                               | Page, forms, saved request continuation, toasts, result dialogs, guided tour and the hosted signing window                          |

The routes cover runtime, session, sign-in, callbacks, retry and logout; workspace reads; saving, reading, performing and authorizing work; wallet enrollment and registration; signing reviews; hosted launch and status; and signature preparation.

Cookies carry only opaque references. Writes require the exact origin and a session-bound CSRF token. The sign-in and action callbacks use short-lived Lax flow cookies so the callback works even when the Strict session cookie is not sent. The app checks that the action locator and the returned nonce match before redirecting to the provider. A provider code or proof is never redeemed twice. If the API response to a sign-in is lost, retry resumes the same saved callback, including after a restart.

## Waiting for Staff Wallet Provisioning

The first provisioning request can reserve the staff wallet while the provider is still preparing it. The app accepts this only when the staff member had no wallet before the request and the list now shows exactly one matching pending wallet. The saved request keeps that wallet ID with a `pending_provider` result and discards its grant and review. The response is HTTP 503 `STAFF_MPC_PROVISIONING_PENDING` with `Retry-After: 1`. The reservation is complete; enrollment is still pending.

While waiting, read the saved request and wallet state. Do not repeat the provisioning request or reuse its grant. When the same wallet is `pending_provisioning` with provider resolution `resolved`, choose **Finish Wallet Setup**, which needs a new request and a fresh sign-in. The public address can stay empty until the separate proof-of-possession registration. The app pins the wallet ID and address for Finish and checks them again before opening hosted wallet setup. A missing, foreign, duplicate or unverified wallet stops the flow. Any other 503 means the outcome is unknown.

## Signing and Financial Rules

Wallet setup and transaction signing happen in the XKOVA signing window. The page opens the one-use launch URL from a user click, and only when it is on the signing origin returned by `/api/workforce/runtime` (`XKOVA_SIGNING_ORIGIN`). The server keeps the hosted action ID and reads its status from XKOVA. Return to the app and choose **Check Hosted Status**. A signed result continues through a fresh sign-in and submission. Closing the window neither cancels the action nor permits a retry.

- XKOVA IDs with the `stf_`, `vlt_` and `ctk_` prefixes are opaque 22-character base62 IDs. The enrollment `typed_data.message.staffId` is a different UUID returned by the API and signed unchanged. The app does not convert IDs or link accounts by email.
- Mint and treasury amounts are integer decimal strings in the token's smallest unit, converted from verified precision. Signing chain IDs come from `chain.ref`, not the deprecated `chain_id` UUID.
- Each product mutation has a saved reference that is also its idempotency key. After an ambiguous response, the work stays unknown across restarts and the affected vault or token is fenced against other mutations, including from another provider configuration in the same workspace. Only the original staff member gets the work reference back.
- Governance-held responses keep the fence: approval is pending and no result is assumed. The app has no endpoint that retries a mutation or clears an unknown state. A lost action-grant response is also unknown and cannot be reused. Status polling is read-only and bounded.
- Only verified owner signatures over the unchanged Safe request count toward the threshold. A signed request, action grant, wallet admission, reached threshold or relay acknowledgment is not settlement. Confirmation, policy and supply changes come only from XKOVA reads.

## Existing Resources and Creation

Existing tokens and vaults need explicit grants from the administrator. For a token with a managed Control Safe, grant both the token and the Control Safe to the signer. The signer must also be a current owner with an active staff wallet.

Signing review and cancellation use `admin_safe_address` from `tokenization.retrieve`. Signing review also checks any saved deployment binding, the operation’s signing domain, token, chain and recomputed Safe digest. If the token reports no admin Safe, the starter stops the Safe operation.

Creating new resources uses the request workflow in [resource requests](request-receipts.md). Creating a resource does not grant the creator access to it: an administrator assigns it in the Console and the staff member signs in again. There is no fallback to a tenant key, self-admission or wider visibility.

## Access Registry Attachment Before Mint

After a deploy with an access registry, XKOVA builds the registry attachment: a tokenization operation of kind `set_policy` whose `access_registry_proxy_address` equals the token's registry. It appears in `tokenization.listOperations` like any other operation. XKOVA refuses a token build while an unsigned operation or unexecuted treasury transfer holds an earlier nonce on the same Control Safe, so the attachment must be signed and executed before a mint is built.

[`sandbox/registry-wire.ts`](../apps/api/src/sandbox/registry-wire.ts) uses `access_registry_attachment` from `tokenization.retrieve`. The operation list describes the signing phase of the exact pending `operation_id`. [`sandbox/product.ts`](../apps/api/src/sandbox/product.ts) includes `registry` and `mintAvailable` in `GET /api/workforce/workspace`. A mint command returns `409 TOKEN_REGISTRY_NOT_ATTACHED` before submitting a build unless XKOVA reports `attached` or the token has no registry.

| State                | Meaning                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not_configured`     | No access registry. Mint is available.                                                                                                                        |
| `pending_build`      | A registry is recorded but XKOVA has not built the attachment yet. Refresh.                                                                                   |
| `waiting`            | The attachment waits behind an earlier Safe nonce; the page names the operation or treasury transfer.                                                         |
| `awaiting_signature` | **Attach Access Registry** needs owner signatures. Use **Review for Signing**, with the same review, fresh sign-in and hosted signing as any token operation. |
| `executing`          | XKOVA reports a pending attachment. Refresh the workspace for its latest status.                                                                              |
| `attached`           | The token read reports `attached`. Mint is available.                                                                                                         |
| `unattached`         | The token read reports `failed` or `cancelled`. Mint stays unavailable.                                                                                       |
| `unverified`         | A registry is configured and the token read has no recognized attachment state. Mint stays unavailable.                                                       |

The Mint option and **Prepare Exact Request** stay disabled with an explanation until `mintAvailable` is true. The starter never cancels an attachment; a cancelled attachment leaves the registry unattached for good.

If a build is refused with `tokenization_safe_nonce_blocked`, the app returns `409 TOKEN_BUILD_BLOCKED` with the blocking operations (kind and Safe nonce), blocking treasury transfers (vault), `unreserved_safe_nonces` and a truncation flag. The saved request returns to `prepared` with its original key, nothing is retried, and the page shows **Token Operation Blocked** until dismissed. After the named entries are executed or cancelled, the operator prepares or performs the request again. A deploy refused with `tokenization_symbol_reserved` returns `TOKEN_SYMBOL_RESERVED` and asks for another symbol.

## Creation and Governance Requests

The SDK's creation and governance ledger covers nine operations. [Resource requests](request-receipts.md) describes reservation, recovery, the SDK request context and assignment with a new sign-in. It does not apply to transfer, mint, access or pause operations and never clears an existing unknown fence.

## Tests and Distribution

`npm test` covers XKOVA IDs, signed OIDC and the SDK helpers. `npm run test:db` runs the mounted HTTP and SDK code against PostgreSQL with provider and API test doubles, including hosted action references, authority, threshold outcomes and restart recovery.

`npm run test:e2e` includes preview and staff app UI tests with every API response intercepted. Staff app screenshots are labeled synthetic. The tests check preserved input, hover, focus and contrast, toasts and dialogs on desktop and mobile, a guided tour that never mutates, amount conversion, no retry of unknown work, and outcome messages.

The Vite build writes `BROWSER_DEPENDENCY_INVENTORY.json` and `THIRD_PARTY_NOTICES.txt`. See [compatibility](compatibility.md), [dependency licenses](dependency-licenses.md) and [NOTICE](../NOTICE.md).

A real run needs your own staff admission, provider settings and action policy, staff wallet enrollment and signing, independently owned Safe owners and XKOVA-reported outcomes. Member, holder and Console identities stay separate.
