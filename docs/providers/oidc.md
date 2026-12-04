# Other OIDC Providers

This guide lists what the starter requires from any OpenID Connect provider, such as Okta or Microsoft Entra ID. It describes only what the code enforces. The same adapter, `apps/api/src/auth/oidc.ts`, serves the staff (workforce) app and the holder (member) app.

Status: Tested with Auth0 and Amazon Cognito. The `oidc` provider ID is covered by automated tests with a simulated provider only. Okta, Microsoft Entra ID and every other real provider are not tested.

## Contents

- [Client Requirements](#client-requirements)
- [Callbacks](#callbacks)
- [Discovery, Issuer and Keys](#discovery-issuer-and-keys)
- [ID Token Checks](#id-token-checks)
- [Fresh Authorization for Staff Actions](#fresh-authorization-for-staff-actions)
- [Provider IDs in the Configuration](#provider-ids-in-the-configuration)
- [XKOVA Console Registration](#xkova-console-registration)

## Client Requirements

| Requirement                   | Value enforced by the code                                                   |
| ----------------------------- | ---------------------------------------------------------------------------- |
| Client type                   | Confidential client with a client secret, kept on the starter server         |
| Flow                          | Authorization code with PKCE, method S256                                    |
| Scopes                        | `openid email profile`                                                       |
| Token endpoint authentication | `client_secret_post` (client ID and secret in the request body)              |
| ID token signing              | RS256 only                                                                   |
| Transport                     | HTTPS for the issuer, callbacks and JWKS; requests time out after 10 seconds |

The starter sends `state` and `nonce` on every authorization request and checks both on the callback. It always sends `max_age`, so the provider must return `auth_time` in the ID token.

## Callbacks

Register these exact URLs with the provider. The scheme, host, port and path must match.

| App        | Purpose                        | Callback                                               |
| ---------- | ------------------------------ | ------------------------------------------------------ |
| Staff app  | Sign-in                        | `https://localhost:5446/api/workforce/login/callback`  |
| Staff app  | Fresh authorization            | `https://localhost:5446/api/workforce/action/callback` |
| Holder app | Sign-in, provider ID `auth0`   | `https://localhost:5646/api/auth/auth0/callback`       |
| Holder app | Sign-in, provider ID `cognito` | `https://localhost:5646/api/auth/cognito/callback`     |
| Holder app | Sign-in, provider ID `oidc`    | `https://localhost:5646/api/auth/oidc/callback`        |

The staff app callbacks are the same for every provider ID. For another OIDC provider, use the holder app's `oidc` callback. The staff app origin comes from `APP_ORIGIN` (default example `https://localhost:5446`). The holder app origin is fixed at `https://localhost:5646`. The starter does not call a provider logout endpoint, so no logout return URL is needed.

## Discovery, Issuer and Keys

- The starter reads `{issuer}/.well-known/openid-configuration` at startup.
- The discovered `issuer` must equal the configured `issuer` exactly, including any trailing slash.
- The discovered `jwks_uri` must use HTTPS, have the same origin as the issuer and equal the configured `jwksUri`.
- If the provider returns the `iss` authorization response parameter (RFC 9207), it is validated.

## ID Token Checks

On each callback the starter exchanges the code and verifies the ID token. The token must:

- Be signed with RS256 by a key from the pinned JWKS.
- Have `iss` equal to the configured issuer and `aud` containing the client ID.
- Contain `sub`, `iss`, `aud`, `exp`, `iat`, `nonce` and `auth_time`.
- Have a `nonce` equal to the one sent with the request.
- Have `sub` of at most 255 characters.
- Have `azp` equal to the client ID when `azp` is present, or when `aud` has more than one value.
- Have `token_use` equal to `id` when that claim is present.
- Be at most 300 seconds old for sign-in, measured by `iat` and `auth_time`, with 5 seconds of clock tolerance.
- Carry `acr` as a string and `amr` as an array of strings when those claims are present.

Sign-in sends `max_age=300`. The staff app also requires the XKOVA staff application's login policy to use 300 seconds and no login ACR requirement.

## Fresh Authorization for Staff Actions

Staff actions such as submitting a signature need a fresh sign-in. The holder app has no fresh authorization step.

The fresh request uses the action callback and sends `prompt=login` and `max_age=0`. When the XKOVA action policy lists ACR values, the request also sends `acr_values`. The returned ID token must:

- Pass every check in [ID Token Checks](#id-token-checks), with the policy's maximum authentication age (1 to 300 seconds) in place of 300.
- Have an `acr` that is one of the required ACR values, when the policy lists any.
- Have an `amr` that contains every required AMR value, when the policy lists any.
- Have the same `sub` as the signed-in staff member.

The policy is set in the private workforce configuration as `actionPolicy`. It must list at least one ACR or AMR value and match the policy XKOVA returns for the action. Without `actionPolicy`, fresh authorization is refused. Check which `acr` and `amr` values your provider actually signs before you set the policy.

## Provider IDs in the Configuration

Both configuration files accept these provider IDs:

- `auth0` for Auth0.
- `cognito` for Amazon Cognito.
- `oidc` for any other OpenID Connect provider, such as Okta or Microsoft Entra ID.

The sign-in and token checks above are the same for every ID.

- Staff app: the `provider` field is a label only. The callbacks are `/api/workforce/login/callback` and `/api/workforce/action/callback` for every ID.
- Holder app: the `id` field is the label and also selects the callback path. The `oidc` record uses `/api/auth/oidc/callback`. The provider list holds one to three records, one per ID.

The sign-in button for the `oidc` ID reads "Continue With Single Sign-On". To show your provider's name instead, change `providerName` in `apps/web/src/sandbox/App.tsx` and `apps/web/src/holder/App.tsx`.

The automated tests sign a holder in through the `oidc` record with a simulated provider and load staff and holder files that use it. They do not show that a real provider meets these requirements. Okta, Microsoft Entra ID and other real providers have not been run with this starter.

## XKOVA Console Registration

Register the provider in the XKOVA Console as described in [Console setup](../setup-xkova-console.md): a staff application for the staff app and a Member Authentication application for the holder app, using the same issuer, client ID as audience, JWKS URI and RS256. Field mapping is in [workforce integration](../workforce-integration.md) and [holder integration](../holder-integration.md).
