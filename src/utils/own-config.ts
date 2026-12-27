/**
 * Find config files that the user already has for a tool that quicklint sets up.
 */
import * as path from 'node:path';
import { parseJsonObject, readTextIfExists } from './json-file.js';

/**
 * @returns the first of `files` that exists, or package.json when it has `packageKey`
 */
export async function findOwnConfig(
  cwd: string,
  files: string[],
  packageKey: string,
): Promise<string | null> {
  for (const name of files) {
    if ((await readTextIfExists(path.join(cwd, name))) !== null) return name;
  }
  const pkg = await readTextIfExists(path.join(cwd, 'package.json'));
  return pkg !== null && parseJsonObject(pkg)?.[packageKey] ? 'package.json' : null;
}
