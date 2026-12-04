# Console Setup

The preview needs no Console account or keys. This guide gives the order of XKOVA Console setup for the staff (workforce) app and the holder (member) app. Server variables and file fields are in [workforce integration](workforce-integration.md), [holder integration](holder-integration.md) and [configuration](configuration.md).

## Contents

- [Setup Order](#setup-order)
- [Value Map](#value-map)

## Setup Order

1. Sign in to the [XKOVA Console](https://console.xkova.com) with your own operator identity and use a sandbox workspace you own. Complete the security and recovery setup. Each staff member who signs in to the Console or approves governance requests registers the staff passkey the Console asks for; each approval needs a fresh use of that passkey. Keep staff, member and owner identities separate.
2. Prepare a separate confidential provider application for each app. Use the [Auth0](providers/auth0.md), [Cognito](providers/cognito.md) or [other OIDC](providers/oidc.md) guide. Do not reuse another application's registration.
3. Staff app: create a staff application in **Settings → Staff Applications**. Register the provider issuer, client ID, JWKS URI, RS256, authorization endpoint, the origin (default `https://localhost:5446`) and both callbacks. Use a login maximum authentication age of 300 seconds and no login ACR requirement.
4. Holder app: create a Member Authentication application per provider, with the origin `https://localhost:5646` and its callback. Each member application is bound to its own API key; do not overwrite another provider's registration. Member registrations and publishable keys grant no staff authority.
5. Create API keys in **Settings → API keys**: a dedicated, named, expiring sandbox key for the staff app and a separate relay key for holder transfers. Each Member Authentication application also needs the sandbox API key bound to it. Save each one-time secret privately and complete any fresh authorization or governance approval the Console asks for. The minimum product permissions for each key are not yet documented; do not use wildcard permissions.
6. Admit staff and assign resources: admit each provider subject to an active staff identity, set the action policy for fresh authorization, give each owner an active staff wallet, and grant the admin Safe and tokens. Token deployment needs an admin Safe already deployed on the same chain; deploying a token does not create one.
7. Check the member wallet and Safe prerequisites, roles and consents, and the approved recipients. Member funding is not assumed to go to institution vaults.
8. Choose the chain, asset and token, and review fees, policy and entitlements. The preview network and assets are fixtures.
9. Optional: set up webhooks for the staff app as described in [workforce webhooks](workforce-webhooks.md), with a reachable HTTPS URL you own.
10. Run the journey with explicit actions, fresh sign-ins, independent signatures and XKOVA-reported outcomes.

## Value Map

| Source                              | Setting                                                                   | Classification                                |
| ----------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------- |
| Sandbox API origin                  | `XKOVA_API_URL` (staff), `HOLDER_API_URL` (holder)                        | Public; built-in sandbox or an allowed origin |
| Another XKOVA installation          | `XKOVA_ALLOWED_API_ORIGINS`, `XKOVA_SIGNING_ORIGIN`                       | Public; only from your XKOVA contact          |
| Sandbox API keys                    | `apiKey` in the staff file; `apiKey` and `relayApiKey` in the holder file | Server secret; `xkv_test_` prefix             |
| Provider issuer, client ID, JWKS    | `issuer`, `clientId`, `jwksUri` in the private files                      | Public identifiers, no authority              |
| Provider client secret              | `clientSecret` in the private files                                       | Server secret                                 |
| Registration selectors              | `workforceKey`, `applicationId`, `publishableKey`, provider namespace     | Public; bind the app to its registration      |
| Provider issuer and subject         | Console staff admission or member enrollment                              | Sensitive identity; never linked by email     |
| Admin Safe, chain, token            | `issuerAdminSafeAddress`, `allowedChainRefs`, holder token fields         | Public identifiers, checked on the server     |
| Database, encryption, CSRF, webhook | `DATABASE_URL`, key variables, `webhook` in the staff file                | Server secrets                                |

The preview refuses provider and XKOVA settings. Setup never moves funds, deploys, grants roles, mints or signs on its own. Never paste keys or tokens into logs or support requests. See [troubleshooting](troubleshooting.md).
