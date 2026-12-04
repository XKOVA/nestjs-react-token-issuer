# Holder Sandbox Integration

The holder application is a separate member BFF and React entry at **https://localhost:5646**. It completes the issuer's holder-controlled transfer leg after institution workforce deployment, allowlisting and minting. It mounts no workforce/preview identity switch or staff signing route. Existing issuer workforce listeners on 5446/5546 and preview on 3446 remain separate.

The holder flow uses public server SDK **0.1.0-alpha.19** and XKOVA-hosted signing. Local tests use controlled doubles; a real provider sign-in, member wallet, hosted signature and confirmed operation are separate checks (see [optional live testing](optional-live-testing.md)).

## Authority And Public Contracts

The confidential OIDC member application performs signed RS256 code/PKCE/state/nonce verification, exact external-subject enrollment and the public member BFF session exchange. Provider namespaces remain distinct even if subjects or emails match. An opaque `__Host-token-issuer-holder-sandbox` cookie is Secure, HttpOnly, Path=/ and SameSite=Strict; callback flow cookies are bounded SameSite=Lax. The BFF's encrypted PostgreSQL session store serializes refresh/logout across replicas. Provider proofs, provider refresh/access tokens, XKOVA session/refresh material and API credentials never enter the browser.

**Session lifetime.** A holder session created from a customer OIDC sign-in cannot outlive the provider ID token that proved it (often 15 to 60 minutes, depending on the provider's ID token lifetime); XKOVA refresh rotates credentials but cannot extend it. When the provider token ends, the holder signs in again. The browser's `expiresAt` and the session cookie are capped at the earlier of that real XKOVA expiry and the 60-minute application lifetime. The BFF refreshes a session at most once per 30 seconds and not at all once a refresh has shown the expiry cannot move. When the session ends (expiry reached, XKOVA refuses it, or a refresh reports no time left), the local record is deleted, the cookie is cleared, protected routes answer 401 `SESSION_ENDED` (never 502) and `GET /api/holder/session` reads `{ "signedIn": false }`. A failure that arrives after the browser abandoned the request is logged once as `client_aborted` and is not reported as an upstream failure.

A **different ordinary tenant integration principal** performs tokenization build/relay/read operations. Have the normal owner setup allocate the legitimate minimum token role (`tokenize_minter`, or a legitimate inherited role), exact sandbox workspace and selected token. Never substitute a `member_auth`/`workforce_auth` key, staff-session headers, Console cookies, institution private keys or self-granted permissions. Configuration rejects the same key for member auth and relay. API permissions remain authoritative; the starter cannot derive key privileges from their spelling.

The public paths verified from the documentation index and installed package exports/types are:

1. Current enrolled member `resolved.resources.self.walletReadiness()` and `ensureWalletProvisioning()` resolve the canonical member wallet.
2. The separate tenant client's `tokenization.buildGaslessTransferRequest(tokenId, { from, to, amount }, { idempotencyKey })` returns an operation ID and exact `ForwardRequest` EIP-712 data.
3. The current member calls `resources.self.beginHostedTokenTransfer(operationId, origin)` to open a one-use XKOVA signing window for the exact saved transfer. The BFF reads `resources.self.hostedTokenTransferStatus(operationId, origin)`.
4. After XKOVA reports `signed`, the BFF uses the tenant relay principal to call `tokenization.relayHostedTransfer(tokenId, { operation_id: operationId }, { idempotencyKey })`. XKOVA retains and consumes the signature.
5. `tokenization.getOperation(tokenId, operationId)` returns `from`, `to`, `amount`, chain, exact forward typed data, status and transaction hash. Confirmation requires the exact correlated operation's `confirmed` status plus transaction evidence. Relayed, submitted and mined observations alone never become success.

Sources: [documentation index](https://docs.xkova.com/llms.txt), [embedded member integration](https://docs.xkova.com/embedded-member.html), [token standards](https://docs.xkova.com/token-standards.html), [access and policy](https://docs.xkova.com/token-access.html), and the installed public `@xkova/sdk` member and tokenization resource declarations. The resource is accessed as `client.tokenization`; there is no invented tokenization member-action resource.

`CustomerToken` has no public `workspace_id` field. The BFF verifies exact member-application workspace registration, selected token ID, deployment address, internal chain ID and Fuji chain descriptor. The separately allocated relay principal's API workspace scope enforces token workspace ownership. Do not fabricate a response field or infer workspace membership from a token label. The public operation has the fields required for holder/from/to/amount/chain/digest correlation; no private receipt endpoint is used.

## Private Setup And Field Map

You need your own member applications, a tenant relay principal, a selected token deployment and forwarder, and test balances. Use normal Console and provider registration. This application performs no trust registration, role assignment, resource allocation, funding or cleanup.

Use a separate confidential provider application for each supported provider, with exact callback **https://localhost:5646/api/auth/auth0/callback** or **https://localhost:5646/api/auth/cognito/callback**. Register the exact origin **https://localhost:5646** and callback purpose `authorization_result` on its member-auth application. Pin issuer, audience/client ID, JWKS, provider namespace, configuration version, `authorization_nonce` proof binding and RS256. Startup reads these public registration values and refuses mismatches. No wildcard origin, production API endpoint or production key is accepted.

Keep actual files in ignored `.local/`, directories 0700 and files 0600. For example, `.local/holder.json` has this shape; replace every placeholder from your own reviewed sandbox resources:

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

Add a separately registered Cognito entry with `id: "cognito"`; never relabel an Auth0 result as Cognito acceptance or substitute a Cognito identity for an Auth0 row.

| Local Value                                                  | Source And Validation                                                                                                             | Classification                  |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `HOLDER_CONFIG_FILE`                                         | Private selection file above; strict schema rejects extra fields                                                                  | Private path                    |
| `HOLDER_DATABASE_URL`                                        | Developer-owned PostgreSQL with `migrations/001-foundation.sql` applied                                                           | Secret                          |
| `HOLDER_RECORD_ENCRYPTION_KEY`                               | 32 random bytes as 64 lowercase hex characters, shared only by cooperating holder BFFs                                            | Secret                          |
| `HOLDER_CSRF_SECRET`                                         | Separate 32 random bytes as 64 lowercase hex characters                                                                           | Secret                          |
| `HOLDER_API_URL`                                             | Exactly `https://sandbox-api.xkova.com`, or an origin listed in `XKOVA_ALLOWED_API_ORIGINS`; do not append `/v1`                  | Safe identifier                 |
| `XKOVA_ALLOWED_API_ORIGINS`                                  | Optional; exact `https://` origins of another XKOVA installation your XKOVA contact gives you ([configuration](configuration.md)) | Safe identifiers                |
| `XKOVA_SIGNING_ORIGIN`                                       | Optional; exact hosted signing origin, default `https://sign.xkova.com`; returned by `/api/runtime`                               | Safe identifier                 |
| `HOLDER_ORIGIN`                                              | Exactly `https://localhost:5646`                                                                                                  | Public                          |
| `APP_MODE`                                                   | Exactly `sandbox`                                                                                                                 | Public                          |
| `HOLDER_TLS_KEY_FILE`, `HOLDER_TLS_CERT_FILE`                | Private local TLS material trusted for localhost by your development setup                                                        | Secret key / public certificate |
| `tenantId`, `workspaceId`, `tokenId`, `chainId`              | Exact allocated resources; opaque IDs are preserved                                                                               | Safe identifiers                |
| `tokenAddress`, forwarder address/name/version               | Exact deployment and reviewed EIP-712 domain                                                                                      | Safe identifiers                |
| Provider issuer/client ID/JWKS/application/namespace/version | Exact registered confidential OIDC application; startup checks current registration                                               | Safe identifiers                |
| Provider `apiKey`, `clientSecret`; `relayApiKey`             | Separate narrowly granted credentials; all server-only                                                                            | Secrets                         |

With those variables exported, run `DATABASE_URL="$HOLDER_DATABASE_URL" npm run db:migrate`, `npm run build`, then `npm run start:holder`. Alternatively load a private environment file with Node's `--env-file` option when starting the built `apps/api/dist/holder/main.js`. The process binds 127.0.0.1:5646 only and fails if occupied. It never stops operator applications. Frontend `VITE_*` variables are not used.

## Routes, Persistence And Recovery

`apps/api/src/holder/member-auth.ts` owns member authentication and is self-contained in this starter. `stores.ts` adapts the released member session store to encrypted `helper_records`. `config.ts` selects the exact private sandbox material. `transfers.ts` owns review, build, signing checks, durable keys/fence and operation correlation. `service.ts` instantiates the separate tenant relay client without member/staff headers. `app.ts` mounts only holder/auth routes, safe errors, no-store responses, exact Origin checks, session CSRF, bounded JSON/rates and CSP. `main.ts` starts the separate listener.

| Route                                       | Authority And Behavior                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET /api/runtime`, `/api/holder/session`   | Safe runtime/session projections                                                   |
| `POST /api/auth/{provider}/start`, `/retry` | Exact Origin; bounded flow cookie and durable PKCE/provider-proof recovery         |
| `GET /api/auth/{provider}/callback`         | Exact state/callback/provider flow; raw proof remains encrypted server-side        |
| `POST /api/holder/logout`, `/refresh`       | Verified current session and session-bound CSRF                                    |
| `GET /api/holder/workspace`                 | Current holder wallet/balance and one configured token only                        |
| `POST /api/holder/wallet/provision`         | Bodyless current-member canonical provisioning, persistent retry key               |
| `POST /api/holder/transfers`                | Strict recipient/decimal amount/reference; sender/token/chain are server-derived   |
| `GET /api/holder/transfers/{reference}`     | Exact current provider/application/member owns saved work                          |
| `POST …/{reference}/build`                  | Persists building first; deliberate ambiguous build recovery reuses the same key   |
| `POST …/{reference}/hosted`                 | One-use hosted signing launch for a ready unexpired exact review                   |
| `GET …/{reference}/hosted`                  | Read the current holder’s hosted signing status for the saved operation            |
| `POST …/{reference}/relay`                  | Signed hosted status, exact saved operation, current wallet and separate relay key |
| `POST …/{reference}/reconcile`              | Reads exact known operation; never repeats a financial mutation                    |

Recipient and amount are immutable after save. The BFF derives integer units from verified token precision, rejects rounding/insufficient balance/zero or self recipient, verifies exact ERC20 transfer calldata, current wallet/from, configured deployment/chain/forwarder/domain, uint fields, nonce, bounded deadline and digest. XKOVA handles the signature. The BFF checks the current canonical wallet and exact hosted operation before relaying. The API/chain recheck token activity, forwarder nonce/domain/deadline, screening, policy, access list, pause and balance; BFF review never replaces those checks.

Encrypted store namespaces separate holder sessions, provider transactions, callback recovery, canonical provisioning identities, transfers and per-holder fences from workforce stores. Advisory locks serialize replicas. Awaited checkpoints commit before transport; an enclosing rollback must not erase a one-time proof or possibly accepted request. No provider code is exchanged twice after an ambiguous unstaged response; retry is permitted only with staged proof/completed helper state. Exact logout cannot be resurrected by replacement/upsert.

Financial work/fences survive application-session and review expiry. They currently use an explicit year-9999 retention sentinel so ordinary expired-session cleanup cannot silently discard unresolved work; operators must retain these records and encryption keys until exact upstream reconciliation and a documented archive decision. This small starter retains resolved financial work too; add a reviewed legal/security retention/archive policy before production. There is no cleanup route, automatic retry, reset, fabricated cancellation or private-key export. If a relay response is lost, the encrypted attempt marker and relay key remain, and the UI reads the existing operation. If the API still cannot establish a terminal outcome, the fence remains. An expired unsigned operation also stays fenced until an authoritative terminal outcome; no public cancellation contract is invented.

The UI uses controlled inputs, a read-only progress strip, exact review and one continuation action after it. Errors persist in viewport toasts; details are safe read-only native modals with focus restoration. Identity changes abort requests/ceremonies and discard stale responses, reviews and private inputs. TourKit chapters are opt-in, memory-only explanations with explicit handoff to real controls; Next/Back cannot sign or mutate.

## Public Chain References

The holder's existing internal configuration and projection keep the exact `eip155:43113` pin. Public token, wallet and operation descriptors carry decimal `chain.ref: "43113"`. Each boundary explicitly compares that public ref against the unchanged internal pin; it does not normalize an already-prefixed, zero-padded or different public reference into a match. Existing token/chain UUID, EVM/testnet, wallet ownership/address, typed-data domain and exact saved-operation checks remain in force. This differs from the workforce configuration, whose public-reference allowlist uses decimal strings directly.

## Focused Verification

`HT01–HT08` cover immutable authority, amount and calldata, exact hosted operation references, isolation, pause, deadline/domain tampering and lost-response recovery. `HT19` checks the SDK transport for the separate relay principal. Run both with `npm test -- tests/unit/holder-transfer.test.ts tests/unit/holder-transport.test.ts`.

`HT09–HT12` are isolated real PostgreSQL + signed synthetic OIDC/HTTP tests in `tests/integration/holder-runtime.test.ts`; run `node tests/support/run-holder-db.mjs` with Docker available. It owns a unique disposable PostgreSQL 17 container with the exact bounded private tmpfs `/var/lib/postgresql/data:rw,nosuid,noexec,size=256m` and selects only `tests/support/holder-db.config.ts`. Assertions verify stock `fsync=on`, `synchronous_commit=on`, `full_page_writes=on` and `wal_level=replica`; no WAL/durability setting is disabled. The tmpfs is test-only and is not a production database retention/deployment recipe. Tests verify staged enrollment recovery after BFF restart, exact callback/session binding, provider isolation, CSRF/origin/logout and encrypted durable holder fences across replicas. They are intentionally separate from the workforce database suite. `HT21–HT24` in the same file cover a burst of holder reads with a slow session endpoint sharing one validation, logout replay refused at once, a session lock timeout returning 503 `LOCAL_STATE_BUSY` with one bounded log line, no advisory lock during holder upstream reads, and one upstream build and relay under concurrent identical requests. `HT25–HT26` cover a provider-bound session (cookie and `expiresAt` capped at its real end, no refresh storm in the final minute, 401 `SESSION_ENDED` after the end) and an upstream revocation behind a protected call answering 401 `SESSION_ENDED` rather than 502. The workforce equivalents are `RS17` in `tests/integration/workforce-runtime.test.ts`.

`HT16–HT18` use `npx playwright test --config tests/support/holder-playwright.config.ts` after build. The runner owns a fresh preview fixture listener on **6746**, refuses an existing listener, intercepts every API response and rejects external provider/vendor requests. It checks review/outcome recovery, bounded wallet-readiness re-checks (HT20), desktop accessibility, narrow/reduced-motion errors, safe details/focus, identity clearing and pure tour behavior. Screenshots are labeled synthetic and retained in ignored test results. This is not hosted provider/login, real wallet signing or chain evidence.

Controlled doubles and unexecuted suites are never live passes. Physical passkeys, alternate browsers, provider screenshots, real signatures, restriction and pause changes and confirmed receipts need their own optional live checks.

## SDK Alpha.19 Session and Readiness Changes

Holder sessions resolve through `XKOVAMemberBffClient.resolveResources` with `exclusiveValidation: false`: exact-session validation runs outside the store's exclusive section and concurrent requests share one validation. After one refresh that does not move the provider-bound expiry, the SDK writes `refreshCeilingExpiresAt` and stops refreshing; the encrypted helper record keeps that field. Terminal errors are recognized with `isXKOVAMemberSessionTerminalError`, which deletes the local record and answers 401 `SESSION_ENDED`. The cookie and browser expiry stay capped at the earlier of the XKOVA and application expiry.

Wallet readiness gates on the selected chain's `chains` entry for the exact wallet, not on the aggregate `status`, which reads `provisioning` while any chain's monitoring lags. A `wallet_monitoring_not_ready` refusal is a 503 `WALLET_MONITORING_NOT_READY` with its Retry-After; the holder waits and continues the same saved transfer.
