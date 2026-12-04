# Configuration

No `.env` file is loaded. Vite uses `envDir: false` and no `VITE_*` settings.

## Contents

- [Preview](#preview)
- [Sandbox Apps](#sandbox-apps)
- [XKOVA Installation](#xkova-installation)
- [Local TLS and Database](#local-tls-and-database)

## Preview

The preview defaults to `APP_MODE=preview`, `APP_ORIGIN=https://localhost:3446` and `PORT=3446`. The origin must be HTTPS with no path, query or fragment. The preview refuses any exported `XKOVA_*`, `OIDC_*`, `AUTH0_*` or `COGNITO_*` variable.

## Sandbox Apps

The sandbox apps need private configuration and stop at startup when a setting is missing or invalid. They refuse production modes, production API origins and live API keys.

- Staff app: `npm run start:sandbox`; see [workforce integration](workforce-integration.md).
- Holder app: `npm run start:holder`; see [holder integration](holder-integration.md).

## XKOVA Installation

Both sandbox apps call `https://sandbox-api.xkova.com` and open hosted signing at `https://sign.xkova.com` by default. For another XKOVA installation your XKOVA contact gives you, set these server variables:

| Variable                    | Value                                                                                                                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `XKOVA_ALLOWED_API_ORIGINS` | Optional comma-separated list of exact `https://` origins added to the built-in list, so `XKOVA_API_URL` (staff) and `HOLDER_API_URL` (holder) may name them. No path, trailing slash, wildcard or IP address. `http://` and empty items stop startup. |
| `XKOVA_SIGNING_ORIGIN`      | Optional exact `https://` origin of the XKOVA-hosted signing page, default `https://sign.xkova.com`. The server returns it through `/api/runtime`, and the browser opens only launch URLs on this origin.                                              |

Example:

```sh
XKOVA_ALLOWED_API_ORIGINS=https://api.example.test
XKOVA_API_URL=https://api.example.test
XKOVA_SIGNING_ORIGIN=https://sign.example.test
```

The API URL is an origin only; do not append `/v1`. These values are public. Keep API keys, client secrets and encryption keys in private files or a secret store, never in browser configuration. Never put provisioning, management API or cloud credentials in the application runtime.

## Local TLS and Database

`npm run cert` creates owner-only files in `.local/tls/`: a 30-day localhost certificate and key. Existing files are kept, and no system trust store is changed. You can use your own trusted localhost certificate instead.

Optional local PostgreSQL:

```sh
docker compose up -d postgres
DATABASE_URL=postgresql://starter:local-development-only@127.0.0.1:55436/starter npm run db:migrate
DATABASE_URL=postgresql://starter:local-development-only@127.0.0.1:55436/starter npm run db:cleanup
```

The password shown is a public development value bound to loopback. `npm run test:db` creates its own temporary container with a random password and stops only that container. PostgreSQL 17.11 is digest-pinned for arm64 and amd64, and migrations are versioned and run in order. Cleanup removes expired helper rows and processed events older than seven days; pending jobs remain. Cipher rotation is tested, but there is no key rotation command, backup or restore tooling.

Preview state is held in memory and resets on restart. Production use would need durable product state, verified staff and member authority, key management, distributed rate limits, monitoring, backup and recovery. No production deployment guide is provided.
