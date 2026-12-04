# SDK Usage

Covers Token Issuer and Holder Transfers. All runtime XKOVA business operations use public SDK methods. The reviewed source contains no direct platform API fetch and no generic SDK HTTP request escape hatch.

## Versions and Released Changes

The API pins `@xkova/sdk@0.1.0-alpha.19`. Its declarations were compared with alpha.15: the member and workforce BFF helpers gained the refresh ceiling, validation outside the exclusive store section and (member) `isXKOVAMemberSessionTerminalError`; the token read gained `access_registry_wire_waiting_on`; wallet readiness gained per-chain `chains`; `getOperation` gained an optional trailing query. This starter has no browser SDK dependency.

The holder and workforce frontends each call their own BFF. The token holder uses a separate member registration and a separate tenant relay principal. The browser has no XKOVA package dependency.

## Code Paths

| Server File                                                                    | SDK Integration                                                                                     |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| [`auth/workforce.ts`](../apps/api/src/auth/workforce.ts)                       | Confidential staff login, exact action proof, immutable subject binding and session lifecycle       |
| [`sandbox/service.ts`](../apps/api/src/sandbox/service.ts)                     | Canonical staff wallets and hosted setup/signature completion                                       |
| [`sandbox/product.ts`](../apps/api/src/sandbox/product.ts)                     | Grant-scoped token operations, minting, access changes and pause/unpause                            |
| [`sandbox/ledger.ts`](../apps/api/src/sandbox/ledger.ts)                       | Typed Control Safe/token deployment and supported governance operations                             |
| [`sandbox/request-transport.ts`](../apps/api/src/sandbox/request-transport.ts) | Typed reservation and exact receipt reads                                                           |
| [`sandbox/request-journal.ts`](../apps/api/src/sandbox/request-journal.ts)     | Held/unknown work, assignment and authoritative result correlation                                  |
| [`holder/member-auth.ts`](../apps/api/src/holder/member-auth.ts)               | Separate member enrollment/session authority for the holder                                         |
| [`holder/transfers.ts`](../apps/api/src/holder/transfers.ts)                   | Token reads, exact transfer build, hosted member signing, tenant relay and operation reconciliation |
| [`holder/service.ts`](../apps/api/src/holder/service.ts)                       | SDK tenant relay client with a transport guard against member/staff identity headers                |

Workforce mutation fences use the SDK's `isTerminal()`. The separate holder engine uses `statusOutcome('TokenizationOperationStatus', status)`, preserving unresolved states, exact saved-operation checks and transaction evidence for confirmation.

The SDK's tenant workflows do not replace member fresh-action authorization or independent staff signing. These starters retain durable application work across user interactions and use the supported request-scoped resource clients for each step. Financial retry keys and authority bindings remain persisted.

## Transport Boundaries

Browser `fetch('/api/...')` calls reach this starter's own BFF. Confidential OIDC discovery, JWKS and token exchanges reach the selected Auth0/Cognito provider through `openid-client` and `jose`. Test-injected transports supply synthetic responses only.

XKOVA-hosted signing opens in the browser using a launch returned by the SDK or a saved hosted action ID. The workforce flow uses `wallets.provision()`, `signingBootstrap()`, `hostedStatus()` and `completeHostedSignature()`. Their saved action references bind the hosted completion to the current person and reviewed work. The browser opens only launch URLs on the server-validated signing origin (`XKOVA_SIGNING_ORIGIN`, default `https://sign.xkova.com`) returned by the runtime endpoint; it never derives the signing host from the API origin.

## Treasury Transfer List Types

Public alpha.15 fixes `TreasuryTransferList` and `treasury.listTransfers()` to expose a required `TreasuryTransfer[]` alongside the existing cursor and `has_more` fields. Direct `find` and `map` callbacks now receive the public transfer type. Runtime state validation, ownership checks and the SDK lifecycle mutation fence remain in place. The correction also types `walletTransactions()` through the same public list schema.

The holder relay's `fetchImpl` is the SDK's transport hook. It rejects identity headers and delegates the SDK-prepared request. Its permitted resource interface contains only `retrieve`, `read`, `buildGaslessTransferRequest`, `relayHostedTransfer` and `getOperation`. `tokenization.read()` is a published typed contract-read endpoint for the selected token, including balance, pause and access checks.

## Alpha.19 Adoption

- Access-registry attachment: mint is gated on the `set_policy` operation being `confirmed` ([workforce integration](workforce-integration.md#access-registry-attachment-before-mint)). The attachment is signed through the existing `signingBootstrap()` hosted flow; no new SDK method is used.
- `tokenization_safe_nonce_blocked` and `tokenization_symbol_reserved` are read from `XKOVAApiError.code` and `details` and projected without upstream text.
- Holder sessions call `resolveResources`/`resolveSession` with `exclusiveValidation: false` and rely on the SDK refresh ceiling; the previous local validation cache, refresh-attempt window and expiry-message matching were removed. Workforce resolution passes `exclusiveValidation: false`.
- Mutations pass `{ idempotencyKey }` from the persisted work reference; the SDK sends it as `Idempotency-Key`.
- Not adopted: opt-in member presentations (`presentation: 'embedded' | 'in_page'`) and step plans (`includeStepPlan`, `include: ['step_plan']`). The starter keeps the redirect signing flow.

## Verification

Focused tests cover unresolved work, SDK status handling and authority boundaries. Real provider, signing and settlement checks are optional and change-based; see [optional live testing](optional-live-testing.md).

Before an SDK upgrade, compare the installed public declarations, resource implementations and lockfile with the intended published release. Recheck this map and the relevant local tests. [SDK overview](https://docs.xkova.com/sdk-overview.html), [SDK workflows](https://docs.xkova.com/sdk-workflows.html)

## Existing Member Callback Binding

Server SDK alpha.15 invokes the supplied `ensureMemberEnrollment` hook for every pending OIDC callback after durable proof staging, including an idempotent enrollment result with `created: false`. The starter retains the exact callback’s application/version, namespace, account holder and verified external-subject hash. An identical completed callback returns its original session and reuses that checkpoint without another provider code exchange or enrollment call. The SDK’s opaque `providerSubject` is never parsed or hashed to infer the external subject.

The holder flow retains this binding in its encrypted callback checkpoint; its session application data contains the provider selector. Holder signing remains a separate controlled ceremony.

The callback regressions use real local HTTP/PostgreSQL and signed synthetic OIDC. They cover existing membership, completed retry, a response discarded after the real BFF commit, restart and exact SDK session cleanup without a delivered application cookie. These tests do not establish hosted-provider or signing compatibility.
