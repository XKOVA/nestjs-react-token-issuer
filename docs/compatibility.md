# Compatibility: 0.1.0-preview.1

| Component                   | Selected version                                          |
| --------------------------- | --------------------------------------------------------- |
| Node / npm                  | 22.23.4 / 10.9.9                                          |
| TypeScript                  | 5.9.3, strict                                             |
| NestJS / Swagger            | 12.3.3 / 12.1.0                                           |
| React / Vite / React plugin | 19.3.1 / 8.3.5 / 6.2.1                                    |
| SDK / openid-client         | 0.1.0-alpha.19 / 6.8.9                                    |
| Zod / pg / Vitest           | 4.6.7 / 8.23.1 / 5.1.0                                    |
| Playwright / Chromium / axe | 1.64.1 / 156.0.8078.4 / 4.14.0                            |
| PostgreSQL                  | 17.11; digest-pinned multi-architecture image             |
| Platform                    | macOS arm64 locally; Linux in the bundled GitHub workflow |

## XKOVA Integration

The workforce sandbox uses the server SDK for XKOVA-hosted wallet setup and signing. The holder flow uses a separate hosted transfer signing handoff. Public docs and published types were checked, including [SDK overview](https://docs.xkova.com/sdk-overview.html), [payments](https://docs.xkova.com/payments.html), [deploy/mint](https://docs.xkova.com/deploy-mint.html) and [token policy](https://docs.xkova.com/token-access.html). No business API client is instantiated in preview. The published SDK's cookie/CSRF and webhook utilities are used; their presence is not member or staff authority.

The sandbox accepts the built-in sandbox API origin `https://sandbox-api.xkova.com`, or another XKOVA installation that is named explicitly with `XKOVA_ALLOWED_API_ORIGINS`. Production API origins and keys are refused. See [configuration](configuration.md).

## Public Contract and Limitations

Published tokenization methods include `deployErc20`, `retrieve`, `mint`, `accessListAdd/Remove`, `pause/unpause`, operation retrieval/signature submission and holder transfer build/relay helpers. Their existence does not establish staff proof, exact owner signing or certified transfer eligibility. Real deployment requires an already deployed same-chain admin Safe, appropriate roles/step-up and confirmation; active deployment does not imply explorer verification.

Preview assets, networks, receiving addresses, Safe owners and confirmations are synthetic. Real deployment needs your own Console setup: staff application registration and admission, a deployed same-chain admin Safe, token entitlements and roles, and holder member registration. A successful provider sign-in proves only the sign-in step; wallet access, fresh authorization, signing and settlement are separate capabilities. `npm run test:live` prints a pointer to the [optional live checklist](optional-live-testing.md) and exits 2.

## Public Server SDK Alpha.19

The API pins exact public `@xkova/sdk@0.1.0-alpha.19` (registry integrity `sha512-otvOUdD8Ec/qRRaVrsxRcO1fln3iVS+d9tZUtbncLqgcaFJdgJJyzDA+J6u+ueYyFbEddnUMMVb1/O1SkU5L+Q==`). The lockfile changes only the API workspace pin and the SDK version, resolution and integrity. No workspace depends on `@xkova/browser`. The installed SDK license text is byte-identical to this starter's LICENSE.

| Platform change                           | Handling in this starter                                                                                                                                                                                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-chain wallet readiness (`chains`)     | Holder transfers gate on the selected chain's entry for the exact wallet. `wallet_monitoring_not_ready` is a 503 `WALLET_MONITORING_NOT_READY` with its Retry-After.                                                                         |
| Member session end and refresh ceiling    | Holder sessions use the SDK refresh ceiling, validation outside the exclusive store section and `isXKOVAMemberSessionTerminalError`. The encrypted record store persists `refreshCeilingExpiresAt`. Cookies stay capped at the XKOVA expiry. |
| Workforce session refresh ceiling         | `XKOVAWorkforceBffClient` resolution passes `exclusiveValidation: false`; the encrypted store persists `refreshCeilingExpiresAt`; the staff cookie stays capped at the earlier of one hour and the XKOVA expiry.                             |
| Treasury draft `Idempotency-Key`          | This app never drafts treasury transfers (the product scope fence refuses them). The shared product path sends the persisted work reference as the key and reuses it on recovery.                                                            |
| `tokenization_safe_nonce_blocked`         | Mapped to `TOKEN_BUILD_BLOCKED` with the named operations, transfers, unreserved Safe nonces and truncation flag. The page shows a persistent blocked panel and never retries.                                                               |
| Access-registry attachment (`set_policy`) | Derived from the token read, `access_registry_wire_waiting_on` and the operations list. Mint is offered and attempted only after the attachment is `confirmed`. See [workforce integration](workforce-integration.md).                       |
| `tokenization_symbol_reserved`            | Mapped to `TOKEN_SYMBOL_RESERVED` with a choose-another-symbol message. The ledger keeps its existing receipt reconciliation for the saved request.                                                                                          |
| Contract reads follow the token standard  | The holder reads only ERC-20 `balanceOf`/`paused` and registry `hasAccess`; no `abi_name` is consumed.                                                                                                                                       |
| `getOperation` optional query             | Existing three-argument calls remain valid. Step plans are not requested.                                                                                                                                                                    |
| Staff approval passkey (Console)          | Documented as a Console setup prerequisite.                                                                                                                                                                                                  |
| Restored `description` properties         | No consumer change.                                                                                                                                                                                                                          |
| Opt-in presentations and step plans       | Not adopted. The starter keeps the redirect signing flow and does not request step plans.                                                                                                                                                    |

Payments fee changes, contact email fields and claims status are not used by this starter.
