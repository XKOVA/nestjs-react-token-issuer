# Resource Requests

The staff app uses the public server SDK alpha.19 for resource creation and governance requests. The synthetic preview does not include this workflow. Local tests use test doubles; real setup, provider assurance and signing are covered by [optional live testing](optional-live-testing.md).

## Contents

- [Supported Requests](#supported-requests)
- [Setup and Journey](#setup-and-journey)
- [Routes and Code](#routes-and-code)
- [Outcomes and Recovery](#outcomes-and-recovery)
- [Tests](#tests)

## Supported Requests

The SDK ledger covers nine operations. Treasury uses Safe creation, signer addition and removal, threshold changes and revenue designation. This token issuer uses Control Safe creation and ERC20, ERC721 and ERC1155 deployment. ERC721 and ERC1155 are deployment examples only; the amount-based mint is ERC20 only.

Transfer drafts and execution, mint, access, pause, and wallet enrollment and signing keep their own SDK calls and fences. The ledger does not replay those operations or replace human signatures.

## Setup and Journey

1. Register the staff application in the Console and admit each provider subject to its staff identity. Creation is off by default: an administrator must assign the `creation_operations` delegation. Sign in again to read it.
2. Set `creationChains` in the private workforce file with the chain UUID, decimal reference `43113` and name from your setup. An empty list disables creation. Workforce credentials cannot read `/chains/available`, and the app never falls back to another service key. Existing-resource operations use the current grants.
3. Choose **Load Setup and Permissions** and save the request. Safe owners use distinct `stf_` IDs. The creation rule needs at least two more owners than the threshold: 1-of-3 and 2-of-4 qualify; a smaller margin needs an explicit unsafe acknowledgment. The threshold can never exceed the owner count. Token deployment needs a granted, active admin Safe on the selected chain.
4. Review the saved request and choose **Reserve This Request**. The server saves one idempotency key before the first call, then the API request UUID and the reserved resource and operation IDs. If the reservation response is lost, use **Recover the Same Reservation**, which resends the identical body and key without replaying a business operation.
5. Request fresh authorization, review the API action, complete the provider sign-in, then continue the request. The SDK binds `requestId` and the new action grant; the app adds no custom authority headers.
6. If governance holds the request, read its receipt. `held/no_effect` means no product draft was made, although governance and audit records can exist. Console approval is separate. Refresh, review the ready version, get a new fresh grant and continue the same request with the same method, path, body, query, key and request UUID. The approval ID, fingerprint and requirement version cannot change; the approval version can advance. Nothing runs automatically.
7. An accepted request is not assignment, deployment, signing or settlement. Have the Console administrator assign the new `vlt_` or `ctk_` resource to this staff application, then sign out and sign in again. The creator cannot grant themselves access, and the old session does not gain new claims.
8. Read the assigned resource's own lifecycle. A Control Safe result has a `tka_` authority ID and reserves an underlying `vlt_` wallet; the two IDs are different. Assign and read the underlying wallet, and use its active same-chain address for token deployment. The page shows this wallet lifecycle separately from token authority activation.
9. Signer and threshold changes produce a `trf_` proposal whose kind, parent Safe and chain must match the saved request. Enrolled owners review and sign it through the normal signing flow, then submit it once the threshold is reached. Only this proposal can continue past its parent resource fence. Other drafts stay blocked until XKOVA reports confirmation; one request never clears another request's fence.

Funding is separate: an eligible Safe receives a normal on-chain deposit. The starter has no test faucet and never acts as a member or installs an owner key. Check the asset, the receipt or event and the indexed balance before a transfer.

## Routes and Code

| Route                                                 | Effect                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| `GET /api/workforce/requests/setup`                   | Read the chain configuration and the current delegation and grants |
| `POST /api/workforce/requests`                        | Save a validated request under the current staff session           |
| `POST /api/workforce/work/:reference/reserve`         | Reserve, or recover a reservation with the same key                |
| `GET /api/workforce/work/:reference/receipt`          | Read and validate this person's request; no business change        |
| `POST /api/workforce/work/:reference/approval-review` | Pin the current ready governance version                           |
| `POST /api/workforce/work/:reference/perform`         | Continue the work with the SDK request context                     |
| `POST /api/workforce/work/:reference/authorize`       | Start the provider fresh sign-in                                   |
| `GET /api/workforce/work/:reference/lifecycle`        | Read the granted result's lifecycle                                |

These are the starter's own routes, not XKOVA endpoints. Writes need the session cookie, the same origin and CSRF. XKOVA calls use published SDK methods, including `treasury.deleteSigner` with no JSON body and the saved optional query.

| File                                                              | Purpose                                                                                                     |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `packages/contracts/src/ledger.ts`                                | Shared command, setup and view schemas                                                                      |
| `apps/api/src/sandbox/ledger.ts`                                  | Authority checks, supported methods and receipt and reply validation                                        |
| `apps/api/src/sandbox/request-journal.ts`                         | Encrypted request checkpoints, locks, fences and continuation                                               |
| `apps/api/src/sandbox/request-receipt.ts`, `request-transport.ts` | Receipt validation and the reserve and read helpers                                                         |
| `apps/web/src/sandbox/LedgerWorkspace.tsx`                        | Forms, review, continue action, toasts and the read-only receipt dialog                                     |
| `apps/web/src/sandbox/tour.ts`                                    | Tour chapters for reservation, governance, provider, assignment and lifecycle; Next and Back change nothing |

Separate provider configurations use different cookies, even on localhost. Instances that should cooperate must share the same database and encryption settings. A saved return reference grants nothing; only its owner can resume it after signing in.

## Outcomes and Recovery

If a saved authorization review expires or you sign in again, reopen the saved request and choose **Request Fresh Authorization**. The starter keeps the original reservation and asks XKOVA to review it under the current session. A new provider sign-in is needed before the request runs.

| Receipt                 | Meaning                                                  | Next step                                                                                                   |
| ----------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `reserved / unresolved` | The request exists; its effect is unresolved             | Complete its first fresh-authorization request, or read it after an unknown response; never replace it      |
| `held / no_effect`      | No product draft; governance and audit records can exist | Wait for Console approval, review the ready version and get a new grant                                     |
| `committed / accepted`  | The result is accepted                                   | For creation, Console assignment and a new sign-in; then the result's own lifecycle, signing and settlement |

After an ambiguous response, automatic replay and replacement stay blocked. Read the same receipt. A corrupt or cross-resource receipt, a changed approval, a mismatched result or a missing grant checkpoint does not clear the fence. Keep unresolved state for investigation.

## Tests

- RS01–RS07: public schemas, request context and SDK transport.
- RS08–RS14 in `tests/integration/workforce-runtime.test.ts`: the mounted HTTP and SDK path with signed provider doubles and PostgreSQL, covering default-off authority, serialization, held approvals and new grants, unknown responses, restart, current grants and continuation after a new sign-in.
- RS16: an origin allowed through `XKOVA_ALLOWED_API_ORIGINS` is used for every SDK call, and each sign-in sets an application-specific cookie.
- Chromium tests: forms, continue action, tour handoff, persistent messages and dialog focus, unknown and approval states, mobile keyboard use and reload. They block real providers and wallet vendors and label screenshots as synthetic.

These tests do not cover Console or provider setup, a real hosted signing session, a real approval, or chain settlement.
