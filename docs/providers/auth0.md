# Auth0

This guide connects Auth0 to the staff (workforce) app and the holder (member) app. Use your own Auth0 tenant, test users and XKOVA sandbox. The starter server performs the code exchange; wallet setup and signing happen on XKOVA-hosted pages.

Status: Tested for staff and holder sign-in against an XKOVA sandbox environment on Avalanche Fuji.

## Contents

- [Create the Applications](#create-the-applications)
- [Callbacks](#callbacks)
- [Configure XKOVA and the Starter](#configure-xkova-and-the-starter)
- [Fresh Authorization](#fresh-authorization)
- [Check the Journey](#check-the-journey)

## Create the Applications

Create one **Regular Web Application** for the staff app and a separate one for the holder app. For each:

1. Assign the database connection or identity provider your users sign in with.
2. Enable the Authorization Code grant. The starter sends S256 PKCE and requests `openid email profile`.
3. Set token endpoint authentication to **Client Secret Post** and the ID token algorithm to RS256. Keep the client secret on the starter server.
4. Note the issuer from OIDC discovery, including the trailing slash. For `https://YOUR_TENANT.auth0.com/`, discovery is at `https://YOUR_TENANT.auth0.com/.well-known/openid-configuration`. Copy its `jwks_uri`. The client ID is the audience.

Reference: [Auth0 application setup](https://auth0.com/docs/get-started/auth0-overview/create-applications)

## Callbacks

Add these exact URLs to **Allowed Callback URLs**.

| App        | Purpose             | URL                                                    |
| ---------- | ------------------- | ------------------------------------------------------ |
| Staff app  | Sign-in             | `https://localhost:5446/api/workforce/login/callback`  |
| Staff app  | Fresh authorization | `https://localhost:5446/api/workforce/action/callback` |
| Holder app | Sign-in             | `https://localhost:5646/api/auth/auth0/callback`       |

The scheme, host, port and path must match at Auth0, in the XKOVA Console and in the server configuration. If you change the staff app origin (`APP_ORIGIN`), update all three together. The holder origin is fixed at `https://localhost:5646`. The starter does not call the Auth0 logout endpoint, so no logout URL is needed.

## Configure XKOVA and the Starter

Staff app:

1. In your XKOVA sandbox, create an OIDC staff application in **Settings → Staff Applications**. Register the issuer, client ID, JWKS URI, RS256, the exact origin and both staff callbacks. Use a login maximum authentication age of 300 seconds and no login ACR requirement; the starter refuses any other login policy.
2. Admit each Auth0 subject to the intended active staff identity and grant only the vaults and tokens it will use. When an action needs both the token and its Control Safe, grant both.
3. Copy the registration into the private `WORKFORCE_CONFIG_FILE` with `"provider": "auth0"`, as described in [workforce integration](../workforce-integration.md).

Holder app:

1. Create a Member Authentication application for this Auth0 client, with the origin `https://localhost:5646` and the holder callback above.
2. Add an entry with `"id": "auth0"` to the private `HOLDER_CONFIG_FILE`, as described in [holder integration](../holder-integration.md).

Keep real values in ignored owner-only files or a server secret store.

## Fresh Authorization

Staff actions such as submitting a signature need a fresh Auth0 sign-in. The holder app has no fresh authorization step.

When the XKOVA action policy requires the `phr` (passkey) authentication method, enable **New Universal Login**, **Identifier First** and **Passkeys** on the assigned database connection. Each staff member needs a passkey they can use in their browser. A password sign-in can start a session but does not satisfy a `phr` policy.

Reference: [Auth0 passkey configuration](https://auth0.com/docs/authenticate/database-connections/passkeys/configure-passkey-policy)

Set `actionPolicy` in the workforce configuration to the registered `requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` and `qualificationReference`. The example configuration has no `actionPolicy`, so the app starts but refuses fresh authorization until you add it. Check that a fresh sign-in returns the signed claims your policy requires.

## Check the Journey

In ordinary browsers, sign in separately as the issuer operator, each required signer and the holder. Confirm the grants, run the token controls and the holder transfer, then sign out. Check that a cancelled or insufficient fresh sign-in keeps the saved work and does not open a signing page. Record results by provider and role; sign-in success does not cover signing or settlement. See [optional live testing](../optional-live-testing.md).
