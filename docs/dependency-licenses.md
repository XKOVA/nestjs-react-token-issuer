# Dependency Licenses

The installation with server SDK alpha.19 passes `npm run licenses` for every locked entry. Each entry declares one of the accepted identifiers (MIT, Apache-2.0, ISC, BSD-3-Clause, 0BSD, MPL-2.0, PSF-2.0), so no package needs a manual record. The installed SDK license text is identical to this starter's [LICENSE](../LICENSE). The browser notices contain no wallet vendor dependency. `npm run sbom` generates an ignored CycloneDX inventory.

## How the Check Works

`scripts/licenses.mjs` reads `package-lock.json` and fails on any entry whose declared license is not on the accepted list. For a package with a nonstandard or missing declaration, a maintainer can add a record to `scripts/reviewed-license-evidence.json` with the name, version, integrity, declared license, accepted identifiers and the SHA256 of each shipped legal file, and keep the unchanged legal text in `docs/dependency-license-texts/`. `scripts/license-evidence.mjs` checks both by hash. A changed version, integrity, metadata or text invalidates the record. The record list is currently empty.

```sh
npm run licenses
```

No custom terms or waivers are accepted. The browser build also writes `THIRD_PARTY_NOTICES.txt` and `BROWSER_DEPENDENCY_INVENTORY.json` for the shipped modules; see [NOTICE](../NOTICE.md). Advisories are covered [separately](dependency-advisories.md).
