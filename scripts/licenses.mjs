import { readFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { verifyLicenseEvidence } from './license-evidence.mjs';
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const reviewed = new Set([
  'MIT',
  'Apache-2.0',
  'ISC',
  'BSD-3-Clause',
  '0BSD',
  'MPL-2.0',
  'PSF-2.0',
]);
const evidence = JSON.parse(
  await readFile('scripts/reviewed-license-evidence.json', 'utf8'),
);
if (evidence.schemaVersion !== 1 || !Array.isArray(evidence.records))
  throw Error('Unsupported license evidence');
const unresolved = [];
let checked = 0,
  exactEvidence = 0;
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path || entry.link) continue;
  let license = entry.license;
  const name = path.split('node_modules/').at(-1);
  const known = evidence.records.filter(
    (record) => record.name === name && record.version === entry.version,
  );
  if (known.length) {
    const record = known.find((record) => record.version === entry.version);
    if (
      await verifyLicenseEvidence(
        process.cwd(),
        nodePath.resolve(path),
        name,
        entry,
        record,
      )
    ) {
      checked++;
      exactEvidence++;
      continue;
    }
    unresolved.push(
      `${path}@${entry.version}: exact reviewed identity/text/notice changed`,
    );
    continue;
  }
  // These legacy packages omit license metadata but distribute an MIT LICENSE file.
  if (!license && /node_modules\/(busboy|streamsearch)$/.test(path)) {
    const text = await readFile(`${path}/LICENSE`, 'utf8');
    if (
      text.includes('Permission is hereby granted, free of charge') &&
      text.includes('THE SOFTWARE IS PROVIDED "AS IS"')
    )
      license = 'MIT';
  }
  if (!reviewed.has(license)) {
    unresolved.push(
      `${path}@${entry.version}: ${license ?? 'missing metadata'}`,
    );
    continue;
  }
  checked++;
}
console.log(
  `License metadata/text checked for ${checked} locked entries (${exactEvidence} exact evidence records). Publication notice review remains required.`,
);

if (unresolved.length) {
  console.error(
    `Unresolved license entries (${unresolved.length}):\n${unresolved.map((item) => ' - ' + item).join('\n')}`,
  );
  process.exitCode = 1;
}
