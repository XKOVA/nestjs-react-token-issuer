# SDK Usage

This page maps the staff (workforce) app and the holder (member) app to the public SDK. All XKOVA business operations use published SDK methods. The source has no direct platform API fetch and no generic SDK request escape hatch.

## Contents

- [Versions](#versions)
- [Code Paths](#code-paths)
- [Transport Boundaries](#transport-boundaries)
- [Treasury Transfer List Types](#treasury-transfer-list-types)
- [Alpha.19 Adoption](#alpha19-adoption)
- [Member Callback Binding](#member-callback-binding)
- [Before an SDK Upgrade](#before-an-sdk-upgrade)

## Versions

The API pins `@xkova/sdk@0.1.0-alpha.19`. Compared with alpha.15:

- The member and workforce helpers added the refresh ceiling and session checks outside the store lock, and the member helper added `isXKOVAMemberSessionTerminalError`.
- The token read supplies `access_registry_attachment` and `access_registry_wire_waiting_on`.
- Wallet readiness added per-chain `chains`.
- `getOperation` added an optional trailing query.

The starter has no browser SDK dependency. Each frontend calls its own server. The holder uses a separate member registration and a separate relay key.

## Code Paths

| Server file                                                                    | SDK use                                                                                |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| [`auth/workforce.ts`](../apps/api/src/auth/workforce.ts)                       | Staff sign-in, action proof, subject binding and session lifecycle                     |
| [`sandbox/service.ts`](../apps/api/src/sandbox/service.ts)                     | Staff wallets and hosted setup and signature completion                                |
| [`sandbox/product.ts`](../apps/api/src/sandbox/product.ts)                     | Grant-scoped token operations, minting, access changes and pause                       |
| [`sandbox/ledger.ts`](../apps/api/src/sandbox/ledger.ts)                       | Control Safe and token deployment and governance operations                            |
| [`sandbox/request-transport.ts`](../apps/api/src/sandbox/request-transport.ts) | Reservation and receipt reads                                                          |
| [`sandbox/request-journal.ts`](../apps/api/src/sandbox/request-journal.ts)     | Held and unknown work, assignment and result matching                                  |
| [`holder/member-auth.ts`](../apps/api/src/holder/member-auth.ts)               | Member enrollment and sessions for the holder                                          |
| [`holder/transfers.ts`](../apps/api/src/holder/transfers.ts)                   | Token reads, transfer build, hosted member signing, relay and operation reconciliation |
| [`holder/service.ts`](../apps/api/src/holder/service.ts)                       | Relay client with a transport guard against member and staff identity headers          |

Staff mutation fences use the SDK's `isTerminal()`. The holder uses `statusOutcome('TokenizationOperationStatus', status)`, keeping unresolved states, saved-operation checks and the transaction hash for confirmation.

The SDK's tenant workflows do not replace fresh authorization or independent staff signing. The starter keeps durable work across user steps and uses the request-scoped resource clients for each step. Retry keys and authority bindings are saved.

## Transport Boundaries

Browser `fetch('/api/...')` calls go to the starter's own server. OIDC discovery, JWKS and token requests go to your provider through `openid-client` and `jose`. Tests supply synthetic responses only.

XKOVA-hosted signing opens in the browser from a launch returned by the SDK or a saved hosted action ID. The staff flow uses `wallets.provision()`, `signingBootstrap()`, `hostedStatus()` and `completeHostedSignature()`. Saved action references bind hosted completion to the current person and work. The browser opens only launch URLs on the signing origin returned by the runtime endpoint (`XKOVA_SIGNING_ORIGIN`, default `https://sign.xkova.com`), never one derived from the API origin.

The holder relay's `fetchImpl` is the SDK transport hook. It rejects identity headers and passes on the SDK-prepared request. Its allowed methods are `retrieve`, `read`, `buildGaslessTransferRequest`, `relayHostedTransfer` and `getOperation`. `tokenization.read()` is the published contract-read endpoint for the selected token, used for balance, pause and access checks.

## Treasury Transfer List Types

Since alpha.15, `TreasuryTransferList` and `treasury.listTransfers()` expose a required `TreasuryTransfer[]` with the cursor and `has_more` fields, so `find` and `map` callbacks receive the public transfer type. `walletTransactions()` uses the same list schema. Runtime validation, ownership checks and the SDK lifecycle fence stay in place.

## Alpha.19 Adoption

- Access-registry attachment waits for `tokenization.retrieve` to report `access_registry_attachment.state` as `attached` before mint. Owners sign the pending attachment through the existing `signingBootstrap()` hosted flow. See [workforce integration](workforce-integration.md#access-registry-attachment-before-mint).
- `tokenization_safe_nonce_blocked` and `tokenization_symbol_reserved` are read from `XKOVAApiError.code` and `details` and shown without upstream text.
- Holder sessions call `resolveResources` and `resolveSession` with `exclusiveValidation: false` and use the SDK refresh ceiling; the earlier local validation cache, refresh window and expiry-message matching were removed. Staff resolution also passes `exclusiveValidation: false`.
- Mutations pass `{ idempotencyKey }` from the saved work reference; the SDK sends it as `Idempotency-Key`.
- Not used: opt-in member presentations (`presentation: 'embedded' | 'in_page'`) and step plans (`includeStepPlan`, `include: ['step_plan']`). The starter keeps the redirect signing flow.

## Member Callback Binding

The SDK calls the supplied `ensureMemberEnrollment` hook for every pending OIDC callback after the proof is saved, including an existing enrollment returned with `created: false`. The starter keeps the callback's application and version, namespace, account holder and a hash of the verified external subject. A repeated completed callback returns its original session without another code exchange or enrollment call. The SDK's opaque `providerSubject` is never parsed or hashed.

The holder keeps this binding in its encrypted callback checkpoint; its session data holds the provider ID. Holder signing is a separate step.

The callback tests use local HTTP, PostgreSQL and signed synthetic OIDC. They cover an existing membership, a completed retry, a response lost after the server commit, restart, and SDK session cleanup when the browser never received the cookie.

## Before an SDK Upgrade

Compare the installed public declarations, resource implementations and lockfile with the new release. Update this page and [compatibility](compatibility.md), and rerun the affected tests. Real provider, signing and settlement checks are in [optional live testing](optional-live-testing.md).

References:

- [SDK overview](https://docs.xkova.com/sdk-overview.html)
- [SDK workflows](https://docs.xkova.com/sdk-workflows.html)
