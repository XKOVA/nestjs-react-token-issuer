# Workforce Sandbox Integration

This starter includes a NestJS workforce BFF and React/Vite sandbox entry on public `@xkova/sdk@0.1.0-alpha.19` with XKOVA-hosted wallet setup and signing. The preview remains synthetic. Local tests use controlled provider and API doubles; they do not prove your Console registration, staff authority, signing or token outcomes. See [optional live testing](optional-live-testing.md).

## Run Modes and Setup

`npm run preview` builds and runs the credential-free synthetic application. `npm run start:sandbox` runs the built workforce application only with explicit private configuration. Neither mode falls back to the other. Sandbox rejects production API URLs/keys and resources outside configured test chains.

Before starting sandbox, complete normal Console administrator setup in **Settings → Staff Applications**: register the exact issuer/audience/JWKS/RS256, authorization endpoint, origin, both callbacks, and a dedicated principal; explicitly bind each immutable provider subject to an active staff membership with narrowed roles and vault/token IDs. A runtime key cannot register or admit itself, infer authority from email/groups, or reuse a Console/member session. Registration is immutable: create a replacement key/application, then revoke the old one. Use `workforce_auth` plus required product permissions without wildcards.

The provider callbacks are exactly:

- `https://localhost:5446/api/workforce/login/callback`
- `https://localhost:5446/api/workforce/action/callback`

Use those values only when that is your exact configured origin. Configure the confidential Auth0/Cognito application for authorization code + PKCE with `openid` and the matching logout/origin settings. Keep provider secrets on the BFF. Signed standard ACR/AMR and authentication age must satisfy the registered policy; adding requested scopes does not manufacture assurance. The action policy must be qualified against the actual provider configuration before enabling it.

Copy `config/workforce.example.json` to ignored `.local/workforce.json`, replace every placeholder using verified registration readback, and restrict its permissions to the owner. Start your own PostgreSQL instance and migrate it with `DATABASE_URL=... npm run db:migrate`. Build and create/use your own localhost certificate with `npm run cert && npm run build`. No `.env` is automatically loaded.

Supply these server environment variables through your local secret manager or shell environment, then run `npm run start:sandbox`:

| Variable                               | Value / classification                                                                                                            |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `APP_MODE`                             | Exactly `sandbox`; public mode selector                                                                                           |
| `APP_ORIGIN`, `PORT`                   | Matching exact HTTPS origin and unused loopback port; example `https://localhost:5446` / `5446`                                   |
| `XKOVA_API_URL`                        | Exactly `https://sandbox-api.xkova.com`, or an origin listed in `XKOVA_ALLOWED_API_ORIGINS`; no `/v1` suffix                      |
| `XKOVA_ALLOWED_API_ORIGINS`            | Optional; exact `https://` origins of another XKOVA installation your XKOVA contact gives you ([configuration](configuration.md)) |
| `XKOVA_SIGNING_ORIGIN`                 | Optional; exact hosted signing origin, default `https://sign.xkova.com`                                                           |
| `WORKFORCE_CONFIG_FILE`                | `.local/workforce.json`; private file, never browser configuration                                                                |
| `DATABASE_URL`                         | Dedicated migrated PostgreSQL connection; secret                                                                                  |
| `RECORD_ENCRYPTION_KEY`, `CSRF_SECRET` | Two independent random 32-byte keys encoded as 64 lowercase hex characters; secrets                                               |
| `TLS_KEY_FILE`, `TLS_CERT_FILE`        | Owner-only local TLS files, e.g. `.local/tls/key.pem` and `.local/tls/cert.pem`                                                   |

The app binds `127.0.0.1` and fails if its listener is unavailable. Use a separate port from your preview; never stop another application. Startup validates configuration, database and pinned provider discovery. `/health/ready` says **configuration-validated**, not live qualified.

## Registration File Field Map

| JSON field                                                      | Source and boundary                                                                                                                                                           |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`                                                      | `auth0` or `cognito`; each configuration selects one exact registration                                                                                                       |
| `issuer`, `clientId`, `jwksUri`                                 | Exact provider/Console pins, including issuer trailing slash where applicable                                                                                                 |
| `clientSecret`                                                  | Confidential application secret; server only                                                                                                                                  |
| `apiKey`                                                        | Dedicated workspace sandbox principal beginning `xkv_test_`; secret                                                                                                           |
| `workforceKey`                                                  | Registered `xkova_wf_` selector; server configured, not human authority                                                                                                       |
| `applicationId`, `tenantId`, `workspaceId`, `providerNamespace` | Exact registration readback; never browser-selected or inferred from email                                                                                                    |
| `allowedChainRefs`                                              | Exact allowed decimal EVM test-chain references, such as `43113`; returned `is_testnet` must also be true                                                                     |
| `issuerAdminSafeAddress`                                        | Issuer only: verified same-chain preprovisioned admin Safe; must match returned signing domain                                                                                |
| `actionPolicy` (optional)                                       | Exact qualified `requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` (1–300), and real `qualificationReference`. At least one native ACR/AMR requirement is required |

Configure optional `creationChains` only from verified setup: exact Fuji UUID, decimal `43113` reference and name. The example uses an empty array, so creation stays disabled. Public resource descriptors must match the configured reference exactly; no prefix normalization occurs. See [resource requests](request-receipts.md) for the nine-operation journal, normal assignment/new login and lifecycle.

The example intentionally omits `actionPolicy`; fresh actions fail closed until configured. Login supports empty login ACR requirements only; a nonempty returned login ACR requirement is rejected rather than silently omitted. Do not weaken an upstream policy to run this example.

## Code and HTTP Boundary

- `apps/api/src/sandbox/{main,config,app}.ts`: explicit HTTPS startup, validation, mounted `/api/workforce` routes, exact Origin, bounded JSON/rate limits, safe errors, no-store, CSP and graceful owned-pool shutdown.
- `apps/api/src/auth/{oidc,workforce}.ts`: pinned discovery/JWKS and RS256, full RFC 9207 callback/state/PKCE/nonce/age validation, exact subject/application/tenant/workspace binding, actual remote session/roles/resource resolution and logout.
- `apps/api/src/sandbox/service.ts`: encrypted immutable work records, one-use callbacks, exact-action grants, wallet enrollment/reviews and durable unresolved-resource fences.
- `apps/api/src/sandbox/product.ts`: narrow grant-scoped reads and explicit product operations; returned Safe typed-data hash, nonce, chain and wallet checks. No arbitrary SDK proxy or machine-only fallback.
- `apps/api/src/persistence/`: separate encrypted helper namespaces and PostgreSQL advisory locks/checkpoints. `packages/contracts/src/workforce.ts` defines JSON-safe reviews/admission validation.
- `apps/web/src/sandbox/{App,ProductWorkspace,Sidebar,EnrollmentReview,tour}.tsx` (tour is `.ts`): controlled forms, saved request continuation below the workspace, useful explanations, visible toasts and read-only result dialogs. Tours only explain and focus real controls.
- `apps/web/src/sandbox/App.tsx`: opens the one-use XKOVA signing window from a user gesture and reads hosted status using the saved work reference. Registration or signature submission requires its own exact fresh authorization.

Routes provide runtime/session/login/callback/retry/logout, bounded workspace reads, prepare/read/perform/authorize saved work, action callback, enrollment/registration, exact signing reviews, hosted launch and status, and signature preparation. Cookies carry only opaque references. Writes require exact Origin and session-bound CSRF; callback Lax cookies bind the genuine initiating flow, including returns where the Strict application cookie is absent. The action locator and returned nonce are retained as named fields. The public server helper explicitly requires their equality; a mismatched challenge is rejected before any provider redirect. Unknown codes/proofs are never redeemed a second time. Login recovery resumes the same staged callback after an API response loss, including after restart.

## Waiting For Staff Wallet Provisioning

The first fresh, explicitly authorized provisioning request can reserve the canonical wallet while the provider is still preparing it. The BFF recognizes only the exact documented native pending response after an empty pre-dispatch own-wallet list and a matching singleton pending row from the same staff-bound list. The saved request retains that wallet ID and a `pending_provider` result; its original grant and authorization review are discarded. The safe response is HTTP 503 `STAFF_MPC_PROVISIONING_PENDING` with `Retry-After: 1`. This is a completed reservation step, with enrollment still pending.

Read the saved request and current wallet state while waiting. Do not repeat the provisioning POST, reuse its grant or create another reservation. When the same wallet is `pending_provisioning` with provider resolution `resolved`, use **Finish Wallet Setup** for a new exact request and fresh authorization. The public address can remain null until the separate proof-of-possession registration. The BFF pins the current wallet ID and nullable address for Finish and rechecks them before opening hosted wallet setup. Missing, foreign, multiple, review-required or unverified readbacks fail closed; a generic 503 is still unknown.

## Financial and Signing Invariants

Wallet setup and transaction signing take place in the XKOVA signing window. From a user gesture, open the one-use launch URL returned by the BFF. The browser accepts only launch URLs on the exact signing origin the server returns from `/api/workforce/runtime` (`XKOVA_SIGNING_ORIGIN`). The BFF retains the hosted action ID and reads status from XKOVA. Return to the app and choose **Check Hosted Status**. A signed result can continue through the exact fresh authorization and submission. Closing the window does not authorize a retry or prove cancellation.

Canonical `stf_`, `vlt_` and `ctk_` IDs are opaque 22-base62 IDs. Enrollment `typed_data.message.staffId` is a **different canonical UUID** returned by the API and signed unchanged; public session/wallet staff IDs compare directly. No conversion or email linking is performed. Amounts sent to treasury draft/ERC20 mint are integer decimal strings in smallest units, converted exactly from verified precision. Numeric signing chain IDs come from `chain.ref`, not the deprecated internal UUID `chain_id`.

Each product mutation has a durable immutable reference/idempotency key. An ambiguous response keeps it unknown across restart and fences the affected vault/token against replacement mutations, including another provider registration in the same starter workspace. The owner may restore their original opaque work reference; other humans do not receive it. Governance-held acknowledgments also retain the resource fence: approval is pending, no final product resource is inferred, and no replacement mutation is allowed. Unknown/held outcomes require supported authoritative reconciliation; this starter has no automatic mutation-retry/unknown-clearing endpoint. A lost action-grant response is also unknown and cannot be redeemed/replayed. Read-only polling is bounded and does not mutate.

Only independently verified owner signatures over the unchanged Safe intent may contribute to quorum. A signed request, action grant, wallet admission, threshold or relay acknowledgment is not settlement. Confirmation and policy/supply changes must come from authoritative reads. The existing-token flow prepares mint, allow/remove and pause/unpause operations, then collects independent admin-Safe signatures.

## Existing Resources and Creation

Existing-resource flows require exact administrator-assigned grants. For a token backed by a registered managed Control Safe, assign both the exact customer token and its Control Safe to the signer’s workforce admission. The signer must also be a current owner with an active staff wallet. New-resource creation uses the separately delegated request journal described in [resource requests](request-receipts.md). Acceptance never grants the creator access: normal Console assignment and a new login are required. There is no tenant-key-only creation fallback, self-admission or broader visibility.

## Tests and Distribution Review

`npm test` covers canonical IDs, signed OIDC and SDK helpers. `npm run test:db` uses isolated PostgreSQL and the mounted HTTP/SDK composition against controlled provider and API responses, including hosted action references, authority, quorum outcomes and restart recovery. Real provider signing and chain confirmation have separate live acceptance checks.

`npm run test:e2e` includes preview and all-intercepted workforce UI tests. Workforce screenshots are visibly labeled synthetic and contain no real login/signing data. They verify input preservation, hover/focus/contrast, desktop/mobile toasts and modals, explanatory tours without mutation, exact amount conversion, no retry of saved unknown work and authoritative outcome feedback.

The Vite build emits `BROWSER_DEPENDENCY_INVENTORY.json` and `THIRD_PARTY_NOTICES.txt`. See [compatibility](compatibility.md), [dependency licenses](dependency-licenses.md) and [dependency notices](../NOTICE.md).

A real run still needs your own staff admission, provider permissions and fresh-action policy, staff wallet enrollment and signing, an independently owned Safe quorum and authoritative outcomes. Member, holder and Console identities remain distinct.

## Access Registry Attachment Before Mint

After a deploy with an access registry, XKOVA builds the registry attachment operation itself: a tokenization operation of kind `set_policy` whose `access_registry_proxy_address` equals the token's registry. It appears in `tokenization.listOperations` like any other operation. XKOVA refuses a tokenization build while a lower nonce on the same Control Safe is held by an unsigned operation or an unexecuted treasury transfer, so the attachment must be signed and executed before a mint is built.

[`sandbox/registry-wire.ts`](../apps/api/src/sandbox/registry-wire.ts) derives the attachment state from the single-token read (`access_registry_proxy_address`, `access_control`, `access_registry_wire_waiting_on`) and the operations list. [`sandbox/product.ts`](../apps/api/src/sandbox/product.ts) adds it to each token in `GET /api/workforce/workspace` as `registry` plus `mintAvailable`, and refuses a mint command before any XKOVA call with `409 TOKEN_REGISTRY_NOT_ATTACHED` unless the state is `attached` or the token has no registry.

| State                | Meaning and UI                                                                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not_configured`     | No access registry. Mint is available.                                                                                                                                                             |
| `pending_build`      | A registry is recorded but XKOVA has not built the attachment yet. Refresh existing state.                                                                                                         |
| `waiting`            | XKOVA defers the attachment behind an earlier Safe nonce; the page names the operation or treasury transfer from `access_registry_wire_waiting_on`.                                                |
| `awaiting_signature` | The **Attach Access Registry** operation needs owner signatures. Use its **Review for Signing** button: the same exact review, fresh authorization and hosted signing flow as any token operation. |
| `executing`          | Signed and with the relayer; mint stays unavailable until XKOVA reports `confirmed`.                                                                                                               |
| `attached`           | XKOVA reports the attachment `confirmed`. Mint is available.                                                                                                                                       |
| `unattached`         | The attachment ended `failed` or `reverted`. XKOVA does not build it again, so mint stays unavailable in this starter.                                                                             |

The Mint option and **Prepare Exact Request** stay disabled with an explanation until `mintAvailable` is true. The starter never cancels an attachment operation; cancelling one leaves the registry unattached for good.

If a build is still refused with `tokenization_safe_nonce_blocked`, the error filter returns `409 TOKEN_BUILD_BLOCKED` with a bounded `blocked` projection (blocking operations with kind and Safe nonce, blocking treasury transfers with vault, `unreserved_safe_nonces` and a truncation flag). The saved request returns to `prepared` with its original key, nothing is retried, and the workspace shows a persistent **Token Operation Blocked** panel until dismissed. After the named entries are signed and executed, or cancelled, the operator prepares or performs the request again deliberately. A deploy refused with `tokenization_symbol_reserved` is reported as `TOKEN_SYMBOL_RESERVED` with a choose-another-symbol message; the saved ledger request keeps its receipt reconciliation.

## Creation and Governance Requests

The published SDK supplies the nine-operation creation and governance ledger. The [request workflow](request-receipts.md) covers durable reservation and recovery, exact SDK request context and normal assignment with a new sign-in. It does not apply to transfer, mint, access or pause operations and never releases existing unknown fences.
