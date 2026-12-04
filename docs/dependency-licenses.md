# Dependency License Findings

The pinned server SDK alpha.19 installation passes `npm run licenses` for all locked entries. Every entry declares one of the reviewed simple identifiers (MIT, Apache-2.0, ISC, BSD-3-Clause, 0BSD, MPL-2.0, PSF-2.0), and no entry needs an exact evidence record. The installed SDK license text is byte-identical to this starter's [LICENSE](../LICENSE). The shipped browser notices contain no wallet vendor dependency. `npm run sbom` generates an ignored CycloneDX inventory.

## How the Check Works

`scripts/licenses.mjs` reads `package-lock.json` and fails on any entry whose declared license is outside the reviewed list. For a package with a nonstandard or missing declaration, a maintainer can add an exact record to `scripts/reviewed-license-evidence.json` (name, version, integrity, declared license, reviewed standard identifiers and SHA256 of each shipped legal file) and retain the unchanged legal text under `docs/dependency-license-texts/`. `scripts/license-evidence.mjs` verifies both by hash. A changed version, integrity, metadata or text invalidates the record. The record list is currently empty.

```sh
npm run licenses
```

No custom terms or waivers are accepted. The browser build also emits `THIRD_PARTY_NOTICES.txt` and `BROWSER_DEPENDENCY_INVENTORY.json` for the shipped modules; see [NOTICE](../NOTICE.md). Advisories are tracked [separately](dependency-advisories.md).
