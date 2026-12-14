# Console Setup

The preview needs no Console account or keys. This guide gives the order of XKOVA Console setup for the staff (workforce) app and the holder (member) app. Server variables and file fields are in [workforce integration](workforce-integration.md), [holder integration](holder-integration.md) and [configuration](configuration.md).

For the local application, use Node.js 26.14.0 and its bundled npm 11.21.3.

## Contents

- [Setup Order](#setup-order)
- [Value Map](#value-map)

## Setup Order

1. Sign in to the [XKOVA Console](https://console.xkova.com) with your own operator identity and use a sandbox workspace you own. Keep staff, member and owner identities separate.
2. Under **Settings → Account Security**, register your sign-in passkey, save the recovery codes privately, and acknowledge them. When the Console asks you to approve a protected action, use the same passkey.
3. Prepare a separate confidential provider application for each app. Use the [Auth0](providers/auth0.md), [Cognito](providers/cognito.md) or [other OIDC](providers/oidc.md) guide. Do not reuse another application's registration.
4. Open **Team → Roles** and create a custom role with the exact permissions required for this integration. Use the operation-level authorizations in the [customer API reference](https://docs.xkova.com/reference.html) to check the required permission for each SDK call.
5. In **Settings → API Keys**, choose **New API Key** to create a dedicated, named, expiring sandbox key for the staff app. Select **Staff Applications** (`workforce_auth`), **Tokens** (`token`) and **Treasury** (`treasury`). XKOVA refuses to register a staff application whose key lacks one of the application's product scopes. Create a separate relay key for holder transfers and a sandbox key for each Member Authentication application. Save each one-time secret privately and complete any approval the Console asks for. Select the custom role and required resource scopes, then review the effective permissions in the key preview before creating it. Roles grant permissions and scopes narrow them. Keep keys on the server.
6. Staff app: in **Settings → Staff Applications**, choose **Configure Identity Provider**, then **Register Application**. Bind the backend key, select the `token` and `treasury` product scopes, and enter the provider issuer, client ID, JWKS URI, RS256, authorization endpoint, the origin (default `https://localhost:5446`) and both callbacks. Use a login maximum authentication age of 300 seconds and no login ACR requirement.
7. Holder app: create a Member Authentication application per provider, with the origin `https://localhost:5646` and its callback. Bind each member application to its own API key. Member registrations and publishable keys grant no staff authority.
8. Admit each provider subject to an active staff identity, set the action policy for fresh authorization, and give each owner an active staff wallet. Select the exact staff application and use **Assign People and Resources**, then **Save Assigned Resources**, to grant the admin Safe and tokens. Token deployment needs an admin Safe already deployed on the same chain. Before deploying, check that this Safe has no operation waiting for signatures. The starter uses `tokenization.safeQueue` to read the selected Safe and chain across tokens and vaults.
9. Check the member wallet and Safe prerequisites, roles and consents, and the approved recipients. Member funding is not assumed to go to institution vaults.
10. Choose the chain, asset and token, and review fees, policy and entitlements. The preview network and assets are fixtures.
11. Run the journey with explicit actions, fresh sign-ins, independent signatures and XKOVA-reported outcomes after verifying the keys below. Sign every `set_policy` operation that attaches an access registry. Cancelling it leaves the registry unattached, and XKOVA does not rebuild that attachment.
12. Optional: set up webhooks for the staff app as described in [workforce webhooks](workforce-webhooks.md), with a reachable HTTPS URL you own.

### Staff Application and Session Roles

The staff application key uses the `workforce_auth` protocol scope for `getApplicationStatus()`, login, exchange, and sign-out. It must also carry the `token` and `treasury` product scopes: a staff session receives only the product scopes that both the application and its key carry. Token deployment checks the token scope on the key, and staff read their assigned admin Safe through the treasury scope. Assign business roles and exact resource grants to the signed-in staff identities. The key preview should show the grants for the key you are creating. A signed staff session supplies the roles required by named-role gates.

### Holder and Relay Keys

- Bind a dedicated holder application key with the `member_auth` scope to each Member Authentication application. Holder wallet and hosted-signing operations use the member session.
- The separate relay key uses the `token` scope and `tokenize_minter` for the holder's contract reads and transfer build and relay. Verify the preview includes `token.read` for operation status reads. For a separate key that only reads token operations, assign a role containing only `token.read` and select the `token` scope. The read-only operation path requires a deployment that supports this grant.
- The Safe queue read accepts `token.read` or `treasury.read` with the matching scope. Use a dedicated read key for external queue checks. Staff cancellation in this starter uses `tokenize_admin` with the applicable token grant.

### Verify the Staff Key

Use the registered staff application’s server-side `workforce_auth` key and exact `X-XKOVA-Workforce-Key` selector. At startup the SDK calls `getApplicationStatus()` (`GET /v1/workforce-auth/status`) and verifies the configured sandbox workspace and application. After startup, complete a real staff sign-in and check that the signed-in workspace shows your assigned resources. Use your passkey for protected Console setup.

For a separate product API key without `workforce_auth`, check the scopes with `GET /v1/me/scopes` before putting it into service. Keep holder relay and Member Authentication keys bound to their own configuration.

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
