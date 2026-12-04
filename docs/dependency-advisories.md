# Dependency Advisory Status

`npm audit` against the current lockfile (server SDK alpha.19, no browser SDK) reports **0 vulnerabilities**.

An earlier alpha.19 audit reported one advisory, [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) (`ws` memory exhaustion through unbounded automatic pong responses, affects 8.0.0 to 8.22.2), in `ws@8.21.0` reached through the directly pinned `viem@2.57.16`. The root `package.json` carries an npm `overrides` entry for `ws` at `8.23.0`, the first fixed release. `viem` keeps its reviewed exact pin, so the Safe typed-data hashing used for local digest checks is unchanged. The API never opens a WebSocket through `viem`. Remove the override once a reviewed `viem` release with a fixed `ws` is adopted.

To check the current registry result without changing dependencies:

```sh
npm audit --json --ignore-scripts --package-lock-only --registry=https://registry.npmjs.org
```

Results change as advisories are published. Do not apply `npm audit fix --force` or arbitrary overrides; adopt a supported upstream release and rerun the affected build, notice and test checks. License review is separate; see [dependency licenses](dependency-licenses.md).
