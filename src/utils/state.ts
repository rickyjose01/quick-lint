/**
 * Record of what `quicklint init` created in the host project.
 *
 * `init` and `eject` may only change or delete things that quicklint created. This file is
 * how they tell those apart from the user's own files, hooks and packages.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { QuickLintConfig } from '../types/index.js';
import { parseJsonObject, readTextIfExists, stringifyJson } from './json-file.js';

export const STATE_FILE = '.quicklint-state.json';

export interface InitState {
  /** Packages that `init` installed because the project did not have them. */
  installedPackages: string[];
  /** Whether `init` added `"prepare": "husky"` to package.json. */
  addedPrepareScript: boolean;
  /** Commands that quicklint added, by hook name. */
  hooks: Record<string, string[]>;
  /** Fingerprints of generated JSON files, by file name. */
  files: Record<string, string>;
}

export function emptyState(): InitState {
  return { installedPackages: [], addedPrepareScript: false, hooks: {}, files: {} };
}

/** Read the state file. Returns `null` when `init` has not recorded anything. */
export async function readState(cwd: string): Promise<InitState | null> {
  const text = await readTextIfExists(path.join(cwd, STATE_FILE));
  if (text === null) return null;

  const value = parseJsonObject(text);
  if (!value) {
    throw new Error(`${STATE_FILE} is not valid JSON. Restore it from git, or delete it.`);
  }
  return { ...emptyState(), ...(value as Partial<InitState>) };
}

export async function updateState(
  cwd: string,
  update: (state: InitState) => void,
): Promise<InitState> {
  const state = (await readState(cwd)) ?? emptyState();
  update(state);
  const text = `${JSON.stringify(state, null, 2)}\n`;
  await fs.writeFile(path.join(cwd, STATE_FILE), text, 'utf8');
  return state;
}

/** Format the state file, so that running Prettier on the project does not report it. */
export async function formatState(cwd: string, config: QuickLintConfig): Promise<void> {
  const state = await readState(cwd);
  if (!state) return;
  await fs.writeFile(path.join(cwd, STATE_FILE), await stringifyJson(state, config), 'utf8');
}

/** Fingerprint of a JSON value. Whitespace and comments in the file do not matter. */
export function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
