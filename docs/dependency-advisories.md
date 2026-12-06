# Dependency Advisories

`npm audit` on the current lockfile (server SDK alpha.19, no browser SDK) reports 0 vulnerabilities.

The root `package.json` overrides `ws` to `8.23.1`. This includes the fix for [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), a memory exhaustion issue in releases through 8.22.2. The API uses `viem@2.58.10` for local Safe typed-data hashing and holder transfer validation. It opens no WebSocket transport.

To check the current registry result without changing dependencies:

```sh
npm audit --json --ignore-scripts --package-lock-only --registry=https://registry.npmjs.org
```

Results change as advisories are published. Do not run `npm audit fix --force` or add arbitrary overrides; adopt a supported upstream release and rerun the build, notice and test checks. License review is separate; see [dependency licenses](dependency-licenses.md).
