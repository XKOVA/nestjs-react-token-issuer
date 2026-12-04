# Console Setup

Preview requires **no Console account or keys**. This guide lists the setup order for the workforce and holder sandboxes. Server variables and file fields are in [workforce integration](workforce-integration.md), [holder integration](holder-integration.md) and [configuration](configuration.md).

1. Use your own [Console](https://console.xkova.com) operator identity and developer-owned **sandbox workspace**; complete actual security/recovery setup. Each staff member who signs in to the Console or approves governance requests registers the XKOVA-held staff passkey the Console asks for; approvals need a fresh tap of that passkey. Keep staff/member/owner identities separate.
2. Use `https://localhost:5446` for the default workforce sandbox. Register the exact sign-in and fresh-action callbacks from the [Auth0](providers/auth0.md) or [Cognito](providers/cognito.md) guide with both the provider and the Staff Applications registration. The separate holder app uses its own Member Authentication registration. See the [holder guide](holder-integration.md).
3. **Settings → API keys** is the verified key-creation entry. Create a dedicated named expiring sandbox principal, capture the one-time secret privately, and complete genuine fresh authorization/governance approval where required. Exact product-specific minimum grants remain unverified; do not invent scopes or use wildcard privileges.
4. Prepare separate confidential [Auth0](providers/auth0.md) or [Cognito](providers/cognito.md) applications and test users for this starter. Do not reuse another application's registration or weaken assurance.
5. Verify the exact public trust/role/step-up path. Public tenant OIDC trust registration exists, while Console BYO registration work is separate. One member OIDC application is bound to its API principal; do not overwrite another provider's trust. Member registration/publishable keys do not establish staff API authority.
6. Resolve product authority and signers: staff admission with fresh-action policy, owner staff wallets, a deployed same-chain admin Safe, token entitlements and roles, and the holder transfer path. Console sessions and undocumented administrative routes cannot substitute.
7. Verify canonical member/wallet or deployed Safe prerequisites, applicable roles/consents and approved counterparties/recipients. Real token deployment does not create its admin Safe. Member funding is not assumed to target institutional vaults.
8. Select the actual eligible chain/asset/token and review fees/policy/entitlements. The fixture network/assets are not a certified live pair.
9. Optional: configure webhooks for the workforce sandbox as described in [workforce webhooks](workforce-webhooks.md), with a reachable developer-owned HTTPS URL.
10. Run the journey with explicit product actions, independent fresh authorization and signatures, and authoritative confirmation. Preview cannot replace these steps.

## Value Map

| Source                              | Setting                                                                   | Classification                                  |
| ----------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------- |
| Sandbox API origin                  | `XKOVA_API_URL` (workforce), `HOLDER_API_URL` (holder)                    | Public; built-in sandbox or an allowed origin   |
| Another XKOVA installation          | `XKOVA_ALLOWED_API_ORIGINS`, `XKOVA_SIGNING_ORIGIN`                       | Public; only from your XKOVA contact            |
| Dedicated sandbox API key           | `apiKey` in the workforce file; `apiKey`/`relayApiKey` in the holder file | Server secret; `xkv_test_` prefix               |
| Provider issuer, client ID, JWKS    | `issuer`, `clientId`, `jwksUri` in the private files                      | Public identifiers, not authority               |
| Confidential client secret          | `clientSecret` in the private files                                       | Server secret, never browser                    |
| Registration selectors              | `workforceKey`, `applicationId`, `publishableKey`, namespace              | Non-secret; exact registration binding          |
| Provider issuer + subject           | Console staff admission or member enrollment                              | Sensitive identity; no email linking            |
| Admin Safe, chain, token            | `issuerAdminSafeAddress`, `allowedChainRefs`, holder token fields         | Public identifiers with server authority checks |
| Database, encryption, CSRF, webhook | `DATABASE_URL`, key variables, `provider.webhook`                         | Server secrets                                  |

Preview refuses provider and XKOVA configuration. Setup must not silently move funds, deploy, grant roles, mint or sign. Never paste keys/tokens into logs/support requests. See [troubleshooting](troubleshooting.md).
