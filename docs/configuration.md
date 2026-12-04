# Configuration and Recovery

No `.env` file is loaded. Vite uses `envDir: false` and no `VITE_*` settings. The preview defaults to `APP_MODE=preview`, `APP_ORIGIN=https://localhost:3446`, `PORT=3446`. The origin must be exact HTTPS without path, query or fragment. Preview refuses any exported `XKOVA_*`, `OIDC_*`, `AUTH0_*` or `COGNITO_*` value.

The sandbox servers need explicit private configuration and fail closed on missing or invalid settings; production modes, production API origins and live API keys are rejected:

- Workforce: `npm run start:sandbox`; see [workforce integration](workforce-integration.md).
- Holder: `npm run start:holder`; see [holder integration](holder-integration.md).

## XKOVA Installation

Both sandbox servers call `https://sandbox-api.xkova.com` and open hosted signing at `https://sign.xkova.com` by default. For another XKOVA installation your XKOVA contact gives you, set these server variables. They are read by both the workforce and the holder server.

| Variable                    | Value                                                                                                                                                                                                                                                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `XKOVA_ALLOWED_API_ORIGINS` | Optional comma-separated list of exact `https://` origins added to the built-in allowlist, so `XKOVA_API_URL` (workforce) and `HOLDER_API_URL` (holder) may name them. No path, trailing slash, wildcard or IP address; `http://` and empty items are rejected at startup. |
| `XKOVA_SIGNING_ORIGIN`      | Optional exact `https://` origin of the XKOVA-hosted signing page. Default `https://sign.xkova.com`. The server validates it and returns it through `/api/runtime`; the browser opens only launch URLs on this exact origin.                                               |

Example:

```sh
XKOVA_ALLOWED_API_ORIGINS=https://api.example.test
XKOVA_API_URL=https://api.example.test
XKOVA_SIGNING_ORIGIN=https://sign.example.test
```

The API URL is an origin only; do not append `/v1`. These values are public identifiers, not secrets. Keep API keys, client secrets and encryption keys in private files or a secret store, never in browser configuration. Never put provisioning, management API or cloud credentials in the application runtime.

## Local TLS and Database

`npm run cert` creates owner-only `.local/tls/` files: a 30-day localhost certificate and key. Existing files are preserved and no system trust store is changed. You can also use your own trusted localhost certificate.

Optional local PostgreSQL:

```sh
docker compose up -d postgres
DATABASE_URL=postgresql://starter:local-development-only@127.0.0.1:55436/starter npm run db:migrate
DATABASE_URL=postgresql://starter:local-development-only@127.0.0.1:55436/starter npm run db:cleanup
```

The shown password is a public development value bound to loopback. `npm run test:db` instead creates a uniquely named temporary container with a random credential and stops only that container. PostgreSQL 17.11 is digest-pinned for arm64 and amd64; migrations are versioned and serialized. Cleanup removes expired helper rows and processed events older than seven days; pending jobs remain. Cipher rotation primitives are tested, but there is no key rotation CLI, backup or restore tooling.

Preview state is in memory and resets on restart, including unresolved operations. Production use would need durable product state, verified staff and member authority, key management, distributed rate limits, monitoring, backup and recovery. No production deployment recipe is provided.
