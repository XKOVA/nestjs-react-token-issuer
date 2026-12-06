# Compatibility: 0.1.0-preview.1

## Contents

- [Versions](#versions)
- [What Is Tested](#what-is-tested)
- [XKOVA Integration](#xkova-integration)
- [Limitations](#limitations)
- [Server SDK Alpha.23](#server-sdk-alpha23)

## Versions

The API pins `viem@2.58.10` for local Safe typed-data hashing and holder transfer validation. The lockfile resolves `ws@8.23.1`.

| Component                   | Version                                                   |
| --------------------------- | --------------------------------------------------------- |
| Node / npm                  | 26.14.0 / 11.21.3                                         |
| TypeScript                  | 5.9.3, strict                                             |
| NestJS / Swagger            | 12.6.3 / 12.1.3                                           |
| React / Vite / React plugin | 19.3.1 / 8.4.1 / 6.3.1                                    |
| SDK / openid-client         | 0.1.0-alpha.23 / 6.9.1                                    |
| Zod / pg / Vitest           | 4.6.7 / 8.23.1 / 5.1.2                                    |
| Playwright / Chromium / axe | 1.65.2 / 159.0.8154.6 / 4.14.1                            |
| PostgreSQL                  | 17.11; digest-pinned multi-architecture image             |
| Platform                    | macOS arm64 locally; Linux in the bundled GitHub workflow |

TypeScript stays on 5.9.3 because [NestJS Swagger 12.1.3](https://github.com/nestjs/swagger/blob/12.1.3/package.json) declares a TypeScript peer range of `^5.5.0 || ^6.0.0`.

## What Is Tested

Tested: staff and holder sign-in with Auth0 and Amazon Cognito, and the starter journeys against an XKOVA sandbox environment on Avalanche Fuji.

Supported by the code but not tested: other OIDC providers ([other OIDC](providers/oidc.md)).

Not supported: production API origins and keys, and chains other than the configured test chains.

## XKOVA Integration

The staff app uses the server SDK for XKOVA-hosted wallet setup and signing. The holder app uses a separate hosted transfer signing step. The integration follows the public docs and published types, including the [SDK overview](https://docs.xkova.com/sdk-overview.html), [payments](https://docs.xkova.com/payments.html), [deploy and mint](https://docs.xkova.com/deploy-mint.html) and [token policy](https://docs.xkova.com/token-access.html). The preview creates no business API client; it uses only the SDK's cookie, CSRF and webhook utilities.

The sandbox apps accept the built-in sandbox API origin `https://sandbox-api.xkova.com`, or another XKOVA installation named in `XKOVA_ALLOWED_API_ORIGINS`. Production API origins and keys are refused. See [configuration](configuration.md).

## Limitations

Published tokenization methods include `deployErc20`, `retrieve`, `mint`, `accessListAdd` and `accessListRemove`, `pause` and `unpause`, operation reads and signature submission, and the holder transfer build and relay helpers. Using them still needs staff sign-in, owner signatures and transfer eligibility. A real deployment needs an admin Safe already deployed on the same chain, the right roles and fresh authorization, and confirmation. An active deployment does not mean explorer verification.

Preview assets, networks, addresses, Safe owners and confirmations are fixtures. A real run needs your own Console setup: staff application and admission, an admin Safe on the same chain, token entitlements and roles, and a holder Member Authentication application. Sign-in, wallet access, fresh authorization, signing and settlement are separate capabilities. `npm run test:live` prints a pointer to the [optional live checklist](optional-live-testing.md) and exits 2.

## Server SDK Alpha.23

The API pins `@xkova/sdk@0.1.0-alpha.23` exactly.

Integrity: `sha512-PDllZ6wBQ9sfdDuEt+q3MJrJmuhGcicjfRLE5XKwPOJDaPrW/wUFTlRhmc8UOQ81gum49aTw+ZDyHc2xd07NFw==`

No workspace depends on `@xkova/browser`. The installed SDK license text is identical to this starter's LICENSE.

| Platform change                           | Handling in this starter                                                                                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Per-chain wallet readiness (`chains`)     | Holder transfers use the selected chain's entry for the wallet. `wallet_monitoring_not_ready` returns 503 `WALLET_MONITORING_NOT_READY` with its `Retry-After`.                                                          |
| Member session end and refresh ceiling    | Holder sessions use the SDK refresh ceiling, session checks outside the store lock and `isXKOVAMemberSessionTerminalError`. The encrypted store keeps `refreshCeilingExpiresAt`. Cookies are capped at the XKOVA expiry. |
| Workforce session refresh ceiling         | `XKOVAWorkforceBffClient` resolution passes `exclusiveValidation: false`; the encrypted store keeps `refreshCeilingExpiresAt`; the staff cookie is capped at the earlier of one hour and the XKOVA expiry.               |
| Treasury draft `Idempotency-Key`          | This app never drafts treasury transfers. The shared product path sends the saved work reference as the key and reuses it on recovery.                                                                                   |
| `tokenization_safe_nonce_blocked`         | Returned as `TOKEN_BUILD_BLOCKED` with the named operations, transfers, unreserved Safe nonces and truncation flag. The page shows a blocked panel and never retries.                                                    |
| Access-registry attachment (`set_policy`) | Mint uses the token’s `access_registry_attachment` state. The matching pending operation supplies signing status only. See [workforce integration](workforce-integration.md).                                            |
| `tokenization_symbol_reserved`            | Returned as `TOKEN_SYMBOL_RESERVED` with a message to choose another symbol.                                                                                                                                             |
| Contract reads by token standard          | The holder reads only ERC-20 `balanceOf` and `paused`, and registry `hasAccess`; no `abi_name` is used.                                                                                                                  |
| `getOperation` optional query             | Existing three-argument calls still work. Step plans are not requested.                                                                                                                                                  |
| Staff approval passkey (Console)          | Listed as a Console setup step.                                                                                                                                                                                          |
| Restored `description` properties         | No change needed.                                                                                                                                                                                                        |
| Opt-in presentations and step plans       | Not used. The starter keeps the redirect signing flow.                                                                                                                                                                   |

Payments fee changes, contact email fields and claims status are not used by this starter.
