/**
 * Access to quicklint's own package.json.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_NAME = 'quicklint-react';

/** Root of the installed quicklint package (the parent of `dist/` or `src/`). */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface PackageInfo {
  version: string;
  /** Versions that quicklint works with. */
  peerDependencies: Record<string, string>;
  /** Versions that quicklint is tested with. */
  devDependencies: Record<string, string>;
}

export function getPackageInfo(): PackageInfo {
  const raw = readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8');
  return JSON.parse(raw) as PackageInfo;
}
