# Holder Integration

The holder (member) app is a separate NestJS server and React page at `https://localhost:5646`. A token holder signs in with your provider and transfers their own balance after staff have deployed, allowlisted and minted the token. It has no staff routes, preview role switch or staff signing. It uses the public server SDK `@xkova/sdk@0.1.0-alpha.19`, and the holder signs on an XKOVA-hosted page.

Status: Tested with Auth0 and Amazon Cognito against an XKOVA sandbox environment on Avalanche Fuji. Local tests use provider and API test doubles.

## Contents

- [Sign-In and Sessions](#sign-in-and-sessions)
- [Relay Credential](#relay-credential)
- [Transfer Flow](#transfer-flow)
- [Setup](#setup)
- [Configuration Fields](#configuration-fields)
- [Code and Routes](#code-and-routes)
- [Persistence and Recovery](#persistence-and-recovery)
- [Chain References](#chain-references)
- [SDK Session and Readiness Behavior](#sdk-session-and-readiness-behavior)
- [Tests](#tests)

## Sign-In and Sessions

Each provider has its own confidential client and its own XKOVA Member Authentication application. On sign-in the server:

1. Creates state, nonce and an S256 PKCE challenge through the SDK and redirects to the provider with scopes `openid email profile` and `max_age=300`.
2. On the callback `/api/auth/{provider}/callback`, exchanges the code, verifies the RS256 ID token (issuer, audience, nonce, `auth_time`) and stores the proof encrypted.
3. Enrolls the external subject with XKOVA and exchanges the proof for a member session.

Provider namespaces stay separate even when subjects or emails match. The session cookie `__Host-token-issuer-holder-sandbox` is opaque, Secure, HttpOnly, Path=/ and SameSite=Strict; callback flow cookies are short-lived and SameSite=Lax. Provider tokens, XKOVA session material and API keys never reach the browser. The encrypted PostgreSQL session store serializes refresh and logout across replicas.

At startup the server reads each Member Authentication application and refuses to start unless it matches the configuration: active status, workspace, `oidc` provider kind, publishable key, issuer, provider namespace, client ID as audience, JWKS URI, configuration version, `authorization_nonce` proof binding and RS256 as the only algorithm. The origin `https://localhost:5646` and the callback with purpose `authorization_result` must also be registered.

A holder session cannot outlive the provider ID token that created it, often 15 to 60 minutes depending on the provider. XKOVA refresh rotates credentials but cannot extend that limit. The cookie and the browser's `expiresAt` are capped at the earlier of the XKOVA expiry and the 60-minute application lifetime. The server refreshes at most once every 30 seconds, and stops once a refresh shows the expiry cannot move. When the session ends, the server deletes the local record and clears the cookie; protected routes return 401 `SESSION_ENDED` and `GET /api/holder/session` returns `{ "signedIn": false }`. A failure after the browser abandoned a request is logged once as `client_aborted`.

## Relay Credential

A separate tenant API key builds, relays and reads token operations. Give it the minimum token role, such as `tokenize_minter` or an inherited role, for the sandbox workspace and selected token. Do not use a member or workforce key, staff session, Console cookie, private key or self-granted permission instead. The configuration rejects the same key for member sign-in and relay. API permissions decide what the key can do; the starter does not infer them from its name.

## Transfer Flow

The app uses these published SDK calls:

1. The signed-in member's `resolved.resources.self.walletReadiness()` and `ensureWalletProvisioning()` resolve the member wallet.
2. The relay client's `tokenization.buildGaslessTransferRequest(tokenId, { from, to, amount }, { idempotencyKey })` returns an operation ID and the `ForwardRequest` EIP-712 data.
3. The member's `resources.self.beginHostedTokenTransfer(operationId, origin)` opens a one-use XKOVA signing window for that transfer. The server reads `resources.self.hostedTokenTransferStatus(operationId, origin)`.
4. After XKOVA reports `signed`, the relay client calls `tokenization.relayHostedTransfer(tokenId, { operation_id: operationId }, { idempotencyKey })`. XKOVA keeps and uses the signature.
5. `tokenization.getOperation(tokenId, operationId)` returns `from`, `to`, `amount`, chain, typed data, status and transaction hash. The app shows a transfer as confirmed only when that operation is `confirmed` with a transaction hash. Relayed, submitted or mined states alone are not success.

`CustomerToken` has no public `workspace_id` field. The server checks the member application's workspace, the selected token ID, deployment address, chain ID and Fuji chain descriptor. The relay key's workspace scope enforces token ownership. No private endpoint is used.

Sources:

- [Documentation index](https://docs.xkova.com/llms.txt)
- [Embedded member integration](https://docs.xkova.com/embedded-member.html)
- [Token standards](https://docs.xkova.com/token-standards.html)
- [Access and policy](https://docs.xkova.com/token-access.html)

## Setup

You need your own Member Authentication applications, a relay key, a deployed token with its forwarder, and test balances. The app performs no registration, role assignment, resource allocation, funding or cleanup.

1. For each provider, create a confidential client with callback `https://localhost:5646/api/auth/auth0/callback`, `https://localhost:5646/api/auth/cognito/callback` or, for any other OIDC provider, `https://localhost:5646/api/auth/oidc/callback`. See the [Auth0](providers/auth0.md), [Cognito](providers/cognito.md) and [other OIDC](providers/oidc.md) guides.
2. In the XKOVA Console, create a Member Authentication application for each client with the values listed in [Sign-In and Sessions](#sign-in-and-sessions).
3. Write the private configuration file. Keep real files in the ignored `.local/` folder, with directories at mode 0700 and files at 0600. Replace every placeholder in this example:

```json
{
  "tenantId": "00000000-0000-4000-8000-000000000001",
  "workspaceId": "00000000-0000-4000-8000-000000000002",
  "relayApiKey": "xkv_test_REPLACE_WITH_PRIVATE_RELAY_KEY",
  "tokenId": "ctk_A1b2C3d4E5f6G7h8J9k0L1",
  "chainId": "00000000-0000-4000-8000-000000000003",
  "chainRef": "eip155:43113",
  "tokenAddress": "0x1111111111111111111111111111111111111111",
  "forwarderAddress": "0x2222222222222222222222222222222222222222",
  "forwarderName": "REPLACE_WITH_REVIEWED_DOMAIN_NAME",
  "forwarderVersion": "REPLACE_WITH_REVIEWED_DOMAIN_VERSION",
  "providers": [
    {
      "id": "auth0",
      "issuer": "https://your-tenant.example/",
      "providerNamespace": "REPLACE_WITH_EXACT_REGISTERED_NAMESPACE",
      "clientId": "REPLACE_WITH_PROVIDER_CLIENT_ID",
      "clientSecret": "REPLACE_WITH_PRIVATE_CLIENT_SECRET",
      "jwksUri": "https://your-tenant.example/.well-known/jwks.json",
      "applicationId": "00000000-0000-4000-8000-000000000004",
      "publishableKey": "REPLACE_WITH_MEMBER_APPLICATION_SELECTOR",
      "apiKey": "xkv_test_REPLACE_WITH_PRIVATE_MEMBER_KEY",
      "applicationConfigVersion": 1
    }
  ]
}
```

4. Add an entry with `"id": "cognito"` for a separately registered Cognito application, or `"id": "oidc"` for any other OIDC provider. The file holds one to three entries, one per provider ID. Keep the entries separate; one provider's identity never stands in for another.
5. Set the variables in [Configuration Fields](#configuration-fields), then run `DATABASE_URL="$HOLDER_DATABASE_URL" npm run db:migrate`, `npm run build` and `npm run start:holder`. You can also start `apps/api/dist/holder/main.js` with Node's `--env-file` option and a private file.

The app listens on `127.0.0.1:5646` only and fails if the port is in use. It does not use `VITE_*` variables.

## Configuration Fields

| Value                                                             | Source and validation                                                                                                                             | Classification                 |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `HOLDER_CONFIG_FILE`                                              | Private file above; extra fields are rejected                                                                                                     | Private path                   |
| `HOLDER_DATABASE_URL`                                             | Your PostgreSQL with `migrations/001-foundation.sql` applied                                                                                      | Secret                         |
| `HOLDER_RECORD_ENCRYPTION_KEY`                                    | 32 random bytes as 64 lowercase hex characters, shared only by cooperating holder servers                                                         | Secret                         |
| `HOLDER_CSRF_SECRET`                                              | Separate 32 random bytes as 64 lowercase hex characters                                                                                           | Secret                         |
| `HOLDER_API_URL`                                                  | `https://sandbox-api.xkova.com`, or an origin listed in `XKOVA_ALLOWED_API_ORIGINS`; no `/v1` suffix                                              | Public                         |
| `XKOVA_ALLOWED_API_ORIGINS`                                       | Optional; exact `https://` origins of another XKOVA installation from your XKOVA contact ([configuration](configuration.md))                      | Public                         |
| `XKOVA_SIGNING_ORIGIN`                                            | Optional; hosted signing origin, default `https://sign.xkova.com`; returned by `/api/runtime`                                                     | Public                         |
| `HOLDER_ORIGIN`                                                   | `https://localhost:5646`                                                                                                                          | Public                         |
| `APP_MODE`                                                        | `sandbox`                                                                                                                                         | Public                         |
| `HOLDER_TLS_KEY_FILE`, `HOLDER_TLS_CERT_FILE`                     | Local TLS files trusted for localhost by your development setup                                                                                   | Secret key, public certificate |
| `tenantId`, `workspaceId`, `tokenId`, `chainId`                   | Your allocated resources; opaque IDs are kept as given                                                                                            | Public                         |
| `tokenAddress`, forwarder address, name and version               | Token deployment and its EIP-712 domain                                                                                                           | Public                         |
| Provider `id`                                                     | `auth0`, `cognito` or `oidc` (any other OIDC provider); labels the sign-in button and selects the callback path ([other OIDC](providers/oidc.md)) | Public                         |
| Provider issuer, client ID, JWKS, application, namespace, version | The Member Authentication application; checked at startup                                                                                         | Public                         |
| Provider `apiKey`, `clientSecret`; `relayApiKey`                  | Separate credentials with narrow grants; server only                                                                                              | Secret                         |

## Code and Routes

| File                                    | Responsibility                                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `apps/api/src/holder/member-auth.ts`    | Member sign-in, enrollment, sessions and callback recovery                                            |
| `apps/api/src/holder/stores.ts`         | SDK member session store on encrypted `helper_records`                                                |
| `apps/api/src/holder/config.ts`         | Private configuration                                                                                 |
| `apps/api/src/holder/transfers.ts`      | Review, build, signing checks, saved keys and fences, operation matching                              |
| `apps/api/src/holder/service.ts`        | Relay client, with no member or staff headers                                                         |
| `apps/api/src/holder/app.ts`, `main.ts` | Routes, safe errors, no-store responses, origin and CSRF checks, request limits, CSP and the listener |

| Route                                       | Behavior                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /api/runtime`, `/api/holder/session`   | Safe runtime and session views                                                        |
| `POST /api/auth/{provider}/start`, `/retry` | Exact origin; flow cookie and saved PKCE and proof recovery                           |
| `GET /api/auth/{provider}/callback`         | Checks state, callback and provider; the proof stays encrypted on the server          |
| `POST /api/holder/logout`, `/refresh`       | Current session and session-bound CSRF                                                |
| `GET /api/holder/workspace`                 | Current holder wallet, balance and the configured token                               |
| `POST /api/holder/wallet/provision`         | Member wallet provisioning with a saved retry key                                     |
| `POST /api/holder/transfers`                | Recipient, decimal amount and reference; sender, token and chain come from the server |
| `GET /api/holder/transfers/{reference}`     | Only the provider, application and member that saved it                               |
| `POST …/{reference}/build`                  | Saves `building` first; recovery after an ambiguous build reuses the same key         |
| `POST …/{reference}/hosted`                 | One-use hosted signing launch for a ready, unexpired review                           |
| `GET …/{reference}/hosted`                  | Hosted signing status for the saved operation                                         |
| `POST …/{reference}/relay`                  | Signed status, saved operation, current wallet and the relay key                      |
| `POST …/{reference}/reconcile`              | Reads the known operation; never repeats a financial mutation                         |

Recipient and amount cannot change after saving. The server converts the amount to integer units from verified token precision. It rejects rounding, insufficient balance, zero amounts and self-transfers. It checks the ERC-20 transfer calldata, the current wallet as sender, the configured deployment, chain, forwarder and domain, the numeric fields, nonce, deadline and digest. XKOVA handles the signature. XKOVA and the chain still check token status, forwarder nonce and domain, deadline, screening, policy, access list, pause and balance.

## Persistence and Recovery

Encrypted store namespaces keep holder sessions, provider transactions, callback recovery, wallet provisioning, transfers and per-holder fences apart from staff stores. Advisory locks serialize replicas. Each checkpoint commits before the next network call, so a rollback cannot erase a one-time proof or a request that may have been accepted. A provider code is never exchanged twice; retry needs a saved proof or completed state. A logged-out session cannot be restored.

Financial work and fences outlive the session and review. They use a year-9999 retention value so routine cleanup of expired sessions cannot discard unresolved work. Keep these records and encryption keys until XKOVA reports a final outcome and you decide how to archive them. The starter keeps resolved work too; add a reviewed retention policy before production. There is no cleanup route, automatic retry, reset, invented cancellation or private-key export.

If a relay response is lost, the encrypted attempt marker and relay key remain and the page reads the existing operation. If XKOVA still reports no final outcome, the fence stays. An expired unsigned operation also stays fenced until XKOVA reports a final outcome; there is no public cancellation call.

The page uses controlled inputs, a read-only progress strip, an exact review and one continue action after it. Errors stay in viewport toasts until dismissed, with safe details in read-only dialogs that restore focus. A change of identity cancels requests and clears stale responses, reviews and inputs. The guided tour is opt-in, kept in memory and hands control to the real buttons; Next and Back never sign or mutate.

## Chain References

The holder configuration keeps `eip155:43113` as its chain pin. Public token, wallet and operation descriptors carry the decimal `chain.ref` `"43113"`. Each check compares that value with the pin exactly and does not normalize a prefixed, zero-padded or different value. The workforce configuration uses decimal references directly.

## SDK Session and Readiness Behavior

Holder sessions resolve through `XKOVAMemberBffClient.resolveResources` with `exclusiveValidation: false`, so session checks run outside the store lock and concurrent requests share one check. After a refresh that does not move the provider-bound expiry, the SDK writes `refreshCeilingExpiresAt` and stops refreshing; the encrypted record keeps that field. `isXKOVAMemberSessionTerminalError` identifies an ended session, which deletes the local record and returns 401 `SESSION_ENDED`.

Wallet readiness uses the selected chain's `chains` entry for the wallet, not the overall `status`, which reads `provisioning` while any chain is still catching up. A `wallet_monitoring_not_ready` refusal returns 503 `WALLET_MONITORING_NOT_READY` with its `Retry-After`; the holder waits and continues the same saved transfer.

## Tests

| Test IDs             | Command                                                                                | Coverage                                                                                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HT01–HT08, HT19      | `npm test -- tests/unit/holder-transfer.test.ts tests/unit/holder-transport.test.ts`   | Authority, amounts and calldata, hosted operation references, isolation, pause, deadline and domain tampering, lost responses, relay transport                                                                                                      |
| HT09–HT12, HT21–HT26 | `node tests/support/run-holder-db.mjs` (Docker)                                        | PostgreSQL with signed synthetic OIDC and HTTP: enrollment recovery after restart, callback and session binding, provider isolation, CSRF, origin, logout, fences across replicas, shared session checks, lock timeouts, session end and revocation |
| HT16–HT18, HT20      | `npx playwright test --config tests/support/holder-playwright.config.ts` (after build) | Review and outcome recovery, wallet readiness re-checks, accessibility, narrow and reduced-motion errors, focus, identity clearing, tour behavior                                                                                                   |

The database runner starts its own PostgreSQL 17 container on a private tmpfs (`/var/lib/postgresql/data:rw,nosuid,noexec,size=256m`) and uses `tests/support/holder-db.config.ts`. It checks that `fsync`, `synchronous_commit`, `full_page_writes` and `wal_level=replica` keep their normal values. The tmpfs is for tests only. The staff equivalents are `RS17` in `tests/integration/workforce-runtime.test.ts`.

The browser runner starts its own fixture server on port 6746, refuses an existing listener, intercepts every API response and blocks external requests. Screenshots are labeled synthetic and kept in ignored test results.

These tests use test doubles. Real provider sign-in, member wallets, hosted signatures, restriction and pause changes and confirmed transfers need the [optional live checks](optional-live-testing.md).
