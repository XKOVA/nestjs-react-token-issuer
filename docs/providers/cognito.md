# Amazon Cognito

This guide connects an Amazon Cognito user pool to the staff (workforce) app and the holder (member) app. Use your own user pool, test users and XKOVA sandbox. The starter server performs the code exchange; wallet setup and signing happen on XKOVA-hosted pages.

Status: Tested for staff and holder sign-in against an XKOVA sandbox environment on Avalanche Fuji.

## Contents

- [Create the App Clients](#create-the-app-clients)
- [Callbacks](#callbacks)
- [Configure XKOVA and the Starter](#configure-xkova-and-the-starter)
- [Fresh Authorization](#fresh-authorization)
- [Check the Journey](#check-the-journey)

## Create the App Clients

1. Create or select a user pool. Set up its domain and managed login, with a feature plan that supports the sign-in and fresh-authorization factors you plan to use.
2. Create a confidential app client with a client secret for the staff app and a separate one for the holder app.
3. On each client, enable the identity provider your users sign in with, the Authorization Code grant and the `openid email profile` scopes. The starter sends S256 PKCE and sends the client secret to the token endpoint from the server.
4. The issuer is `https://cognito-idp.REGION.amazonaws.com/USER_POOL_ID`. Copy the `jwks_uri` from its discovery document. The app client ID is the audience. The managed-login domain hosts the sign-in pages and OAuth endpoints.

References: [Cognito managed login](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-managed-login.html), [authorization endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html)

## Callbacks

Add these exact URLs to the app client's allowed callback URLs.

| App        | Purpose             | URL                                                    |
| ---------- | ------------------- | ------------------------------------------------------ |
| Staff app  | Sign-in             | `https://localhost:5446/api/workforce/login/callback`  |
| Staff app  | Fresh authorization | `https://localhost:5446/api/workforce/action/callback` |
| Holder app | Sign-in             | `https://localhost:5646/api/auth/cognito/callback`     |

The scheme, host, port and path must match in Cognito, in the XKOVA Console and in the server configuration. If you change the staff app origin (`APP_ORIGIN`), update all three together. The holder origin is fixed at `https://localhost:5646`. The starter does not call the Cognito logout endpoint, so no sign-out URL is needed.

## Configure XKOVA and the Starter

Staff app:

1. In your XKOVA sandbox, create an OIDC staff application in **Settings → Staff Applications**. Register the issuer, client ID, JWKS URI, RS256, the exact origin and both staff callbacks. Use a login maximum authentication age of 300 seconds and no login ACR requirement; the starter refuses any other login policy.
2. Admit each Cognito subject to the intended active staff identity and grant only the vaults and tokens it will use. When an action needs both the token and its Control Safe, grant both.
3. Copy the registration into the private `WORKFORCE_CONFIG_FILE` with `"provider": "cognito"`, as described in [workforce integration](../workforce-integration.md).

Holder app:

1. Create a Member Authentication application for this Cognito client, with the origin `https://localhost:5646` and the holder callback above.
2. Add an entry with `"id": "cognito"` to the private `HOLDER_CONFIG_FILE`, as described in [holder integration](../holder-integration.md).

Keep real values in ignored owner-only files or a server secret store.

## Fresh Authorization

Staff actions such as submitting a signature need a fresh Cognito sign-in. The holder app has no fresh authorization step.

Set up and enroll the factors your XKOVA action policy requires. When the policy lists ACR values, the starter sends them as `acr_values` and checks the signed `acr`, the required `amr` values and the authentication time. AWS documents password plus TOTP as the default `urn:cognito:loa:4` level. The default `urn:cognito:loa:3` level can include methods other than a passkey, so also require the method in `amr` when the policy needs a specific factor.

Reference: [Cognito step-up authentication](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-step-up-authentication.html)

Set `actionPolicy` in the workforce configuration to the registered `requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` and `qualificationReference`. The example configuration has no `actionPolicy`, so the app starts but refuses fresh authorization until you add it. Check that a fresh sign-in returns the signed claims your policy requires.

## Check the Journey

In ordinary browsers, sign in separately as the issuer operator, each required signer and the holder. Confirm the grants, run the token controls and the holder transfer, then sign out. Check that a cancelled or insufficient fresh sign-in keeps the saved work and does not open a signing page. Record results by provider and role; sign-in success does not cover signing or settlement. See [optional live testing](../optional-live-testing.md).
