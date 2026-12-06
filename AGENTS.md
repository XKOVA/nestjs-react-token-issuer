# Contributor Guide for Coding Agents and Humans

This starter is a small, independent NestJS + React/Vite reference application that teaches XKOVA token issuance: a workforce (staff) sandbox that deploys, allowlists, mints and pauses a token through a Control Safe, and a separate holder sandbox that signs a gasless transfer. A credential-free synthetic preview runs without any account. Read [README](README.md), [architecture](docs/architecture.md) and [SDK usage](docs/sdk-usage.md) before changing code.

## Commands

Node 26.14.0 and npm 11.21.3 (see `.nvmrc` and `package.json` engines).

| Command                                     | Purpose                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------- |
| `npm ci --ignore-scripts`                   | Install from the lockfile                                              |
| `npm run preview`                           | Synthetic preview at https://localhost:3446 (no credentials)           |
| `npm run dev`                               | Watch builds for contracts, API and web                                |
| `npm run check`                             | Build, test types, formatting, hygiene/link scan and license check     |
| `npm test`                                  | Unit and in-process HTTP tests                                         |
| `npm run test:db`                           | Real PostgreSQL tests in a disposable Docker container                 |
| `npm run test:e2e`                          | Bundled Chromium journeys (build first; `E2E_PORT` overrides the port) |
| `npm run test:standalone`                   | Copied-folder install, check, build and test                           |
| `npm run start:sandbox` / `start:holder`    | Built workforce / holder sandbox servers; need explicit private config |
| `npm run format`                            | Prettier                                                               |
| `npm run db:migrate` / `npm run db:cleanup` | Apply migrations / remove expired helper records (`DATABASE_URL`)      |

Ports must be free; never stop a process you did not start. Tests need no accounts or service credentials.

## File Map

- `packages/contracts/src/`: strict shared Zod schemas (`index.ts` preview, `workforce.ts`, `ledger.ts`, `holder.ts`, `origins.ts`).
- `apps/api/src/tokens/`, `preview/`: synthetic preview domain and thin routes. No SDK clients.
- `apps/api/src/auth/`: OIDC adapter and workforce session composition on `@xkova/sdk/workforce-bff`.
- `apps/api/src/sandbox/`: workforce BFF (config, routes, encrypted work and fences, product operations, `registry-wire.ts`, request journal, webhooks).
- `apps/api/src/holder/`: separate holder member BFF (member auth, transfers, tenant relay client).
- `apps/api/src/config/`: preview settings and the shared XKOVA installation origin parser.
- `apps/api/src/persistence/`: encrypted PostgreSQL helper stores, locks and inbox.
- `apps/web/src/app/`, `sandbox/`, `holder/`: preview, workforce and holder React entries.
- `tests/unit`, `tests/integration`, `tests/e2e`, `tests/support`; `migrations/`; `scripts/`.
- `docs/providers/`: Auth0, Amazon Cognito and other OIDC provider setup for the staff and holder apps.

## Invariants

- The starter is an XKOVA API customer only. Use published `@xkova/sdk` methods; do not invent SDK methods, endpoints, headers or Console paths, and do not add wallet, signing, custody, RPC, indexer or relayer vendor SDKs.
- No local signing and no private keys. Wallet setup and signatures happen on the XKOVA-hosted signing page (`XKOVA_SIGNING_ORIGIN`, default `https://sign.xkova.com`), opened from a user gesture.
- Keep API keys, provider secrets, proofs and XKOVA session material server-side. The browser gets only opaque cookies and safe projections. No `VITE_*` secrets.
- Derive identity, roles and resources on the server from the verified session. Never trust browser-selected IDs, link identities by email, or reuse member sessions as staff authority.
- Never auto-retry a mutation. Persist the idempotency key with the saved work, keep ambiguous outcomes unknown and fenced, and reconcile by reading before any new mutation.
- Before any deployment or action that builds a Safe operation, check the admin Safe for operations waiting for signatures. Finish every Safe operation you build by collecting its required signatures, or cancel it only where the published operation rules allow cancellation.
- Sign the access-registry attachment (`set_policy`) before minting. Mint becomes available when the token read reports `access_registry_attachment.state` as `attached`. Show `tokenization_safe_nonce_blocked` as a blocked state and preserve the saved request for deliberate recovery.
- Show confirmation only from authoritative XKOVA state. A redirect, signature or relay acknowledgment is not settlement.
- Amounts are integer base units and decimal strings derived from verified precision.
- Sandbox only: `xkv_test_` keys, the built-in sandbox API origin or origins listed in `XKOVA_ALLOWED_API_ORIGINS`. The production API origin is refused.
- Keep this folder independently installable: no parent paths, sibling imports or private packages. No real `.env`, TLS keys, auth state or recordings in Git.

## Changes

Keep strict TypeScript, runtime validation at boundaries and JSDoc on exported functions. Update code, tests and the affected docs together. UI copy uses Title Case for headings and buttons; errors stay in dismissible toasts and never trigger retries. See [CONTRIBUTING](CONTRIBUTING.md) and [testing](docs/testing.md).
