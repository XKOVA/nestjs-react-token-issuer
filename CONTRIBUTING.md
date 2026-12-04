# Contributing

Read [AGENTS](AGENTS.md) and the [README](README.md) first. No XKOVA account, provider account or service credential is needed for ordinary development.

## Workflow

1. Make a focused change with its tests and documentation.
2. Run `npm run check` and `npm test`. Run `npm run test:db` (Docker) for persistence, session or sandbox changes, and `npm run build && npm run test:e2e` for UI changes. Run `npm run test:standalone` after packaging changes.
3. Describe what you checked. Do not report a skipped check as passing.

To add a preview display field, update `packages/contracts/src/index.ts`, the scoped projection in `apps/api/src/tokens/token-issuer.service.ts` and the UI in `apps/web/src/app/App.tsx`, and add an assertion that other actors still cannot see or change it.

## Rules

- Use published SDK methods only. Treat an SDK upgrade as a compatibility change: compare the published declarations, update [SDK usage](docs/sdk-usage.md) and [compatibility](docs/compatibility.md), and rerun the affected tests.
- Keep exact identity and resource scope, decimal precision, saved reviews, idempotency keys, hosted signing and explicit unresolved states.
- Keep secrets, sign-in state and recordings out of the repository. Use synthetic identities and `example.test` style domains in tests and docs.
- Live tests with real providers are optional and run only on reviewed code; see [optional live testing](docs/optional-live-testing.md). Never run fork code with credentials.

Maintainer: XKOVA Developer Experience (developers@xkova.com). Report security issues privately as described in [SECURITY](SECURITY.md).
