import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

// These extra standard IDs are eligible only inside exact version/integrity/text records.
// They are not a general metadata allowlist and never include custom vendor terms.
const standardIds = new Set([
  'MIT',
  'Apache-2.0',
  'ISC',
  'BSD-3-Clause',
  '0BSD',
  'MPL-2.0',
  'PSF-2.0',
  'Python-2.0',
  'BSD-2-Clause',
  'CC0-1.0',
  'BlueOak-1.0.0',
]);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Checks one reviewed package's exact lock identity, installed legal files and retained notices.
 * Unknown versions, metadata, bytes or missing notices fail closed; no SPDX expression is evaluated generically.
 * @param {string} projectRoot Independent starter root.
 * @param {string} directory Installed package directory selected from the lock.
 * @param {string} name Actual expected package name.
 * @param {{version?:string,integrity?:string,license?:unknown}} entry Exact lock entry.
 * @param {Record<string,unknown>|undefined} record Explicit reviewed evidence; never inferred from a label.
 * @returns {Promise<boolean>} Whether every exact identity and notice condition matches.
 */
export async function verifyLicenseEvidence(
  projectRoot,
  directory,
  name,
  entry,
  record,
) {
  if (
    !record ||
    record.name !== name ||
    record.version !== entry.version ||
    !record.integrity ||
    record.integrity !== entry.integrity ||
    JSON.stringify(record.declaredLicense) !==
      JSON.stringify(entry.license ?? null) ||
    !Array.isArray(record.reviewedStandardIds) ||
    !record.reviewedStandardIds.length ||
    !record.reviewedStandardIds.every((id) => standardIds.has(id)) ||
    !Array.isArray(record.files) ||
    !record.files.length
  )
    return false;
  const noticeRoot =
    path.resolve(projectRoot, 'docs/dependency-license-texts') + path.sep;
  async function noticeMatches(file) {
    if (
      !file ||
      typeof file.notice !== 'string' ||
      !/^[0-9a-f]{64}$/.test(file.sha256)
    )
      return false;
    const location = path.resolve(projectRoot, file.notice);
    return (
      location.startsWith(noticeRoot) &&
      hash(await readFile(location)) === file.sha256
    );
  }
  try {
    const manifest = JSON.parse(
      await readFile(path.join(directory, 'package.json'), 'utf8'),
    );
    if (
      manifest.name !== name ||
      manifest.version !== entry.version ||
      JSON.stringify(manifest.license ?? null) !==
        JSON.stringify(record.manifestLicense)
    )
      return false;
    for (const file of record.files) {
      if (
        !file ||
        typeof file.packageFile !== 'string' ||
        !/^[A-Za-z0-9._-]+$/.test(file.packageFile) ||
        hash(await readFile(path.join(directory, file.packageFile))) !==
          file.sha256 ||
        !(await noticeMatches(file))
      )
        return false;
    }
    for (const file of record.supplementalNotices ?? [])
      if (!(await noticeMatches(file))) return false;
    return true;
  } catch {
    return false;
  }
}
