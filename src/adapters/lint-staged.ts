/**
 * Lint-staged adapter
 */
import * as path from 'node:path';
import { defaultConfig } from '../config/defaults.js';
import type { LintStagedConfig, QuickLintConfig } from '../types/index.js';
import { removeGeneratedJson, writeGeneratedJson } from '../utils/generated-file.js';
import { parseJsonObject, readTextIfExists } from '../utils/json-file.js';
import { logger } from '../utils/logger.js';
import { findOwnConfig } from '../utils/own-config.js';
import { fingerprint, readState, updateState } from '../utils/state.js';

const CONFIG_FILE = '.lintstagedrc.json';

/** Config files that lint-staged reads, besides the generated one. */
const OTHER_CONFIGS = [
  '.lintstagedrc',
  ...['yaml', 'yml', 'js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map((ext) => `.lintstagedrc.${ext}`),
  ...['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map((ext) => `lint-staged.config.${ext}`),
];

type Commands = LintStagedConfig['config'];

/** The default commands of quicklint 1.x. */
const LEGACY_DEFAULTS: Commands = {
  '*.{js,jsx,ts,tsx}': ['eslint --fix', 'prettier --write'],
  '*.{json,md,html,yml,yaml}': ['prettier --write'],
};

/**
 * Write .lintstagedrc.json
 */
export async function setupLintStaged(config: QuickLintConfig): Promise<void> {
  if (!config.lintStaged.enabled) {
    logger.info('Lint-staged is disabled');
    await removeLintStaged(config);
    return;
  }
  const cwd = process.cwd();
  const own = await findOwnConfig(cwd, OTHER_CONFIGS, 'lint-staged');
  if (own && (await readTextIfExists(path.join(cwd, CONFIG_FILE))) === null) {
    logger.warn(
      `Kept your own lint-staged config in ${own}. To check commits with quicklint, add "quicklint lint --fix" and "quicklint format" to it`,
    );
    return;
  }
  if (own) {
    logger.warn(
      `lint-staged is configured in both ${own} and ${CONFIG_FILE}, but uses only one of them. Keep one`,
    );
  }
  await writeGeneratedJson(cwd, CONFIG_FILE, config.lintStaged.config, config);
}

/**
 * What quicklint 1.x wrote for this config: it had other default commands, and added the
 * user's arrays to them instead of replacing them.
 */
function legacyCommands(config: QuickLintConfig): Commands {
  const commands: Commands = { ...LEGACY_DEFAULTS };
  for (const [glob, value] of Object.entries(config.lintStaged.config)) {
    const current = defaultConfig.lintStaged.config[glob];
    if (current && fingerprint(value) === fingerprint(current)) continue;
    const legacy = LEGACY_DEFAULTS[glob];
    commands[glob] =
      Array.isArray(legacy) && Array.isArray(value) ? [...new Set([...legacy, ...value])] : value;
  }
  return commands;
}

async function isLegacyFile(cwd: string, config: QuickLintConfig): Promise<boolean> {
  const text = await readTextIfExists(path.join(cwd, CONFIG_FILE));
  const current = text === null ? null : parseJsonObject(text);
  return current !== null && fingerprint(current) === fingerprint(legacyCommands(config));
}

/** Take over the lint-staged config of a project that was set up by quicklint 1.x. */
export async function adoptLegacyLintStaged(cwd: string, config: QuickLintConfig): Promise<void> {
  if (!(await isLegacyFile(cwd, config))) return;
  await updateState(cwd, (state) => {
    state.files[CONFIG_FILE] = fingerprint(legacyCommands(config));
  });
}

/**
 * Remove the generated lint-staged config
 */
export async function removeLintStaged(config: QuickLintConfig, dryRun = false): Promise<void> {
  const cwd = process.cwd();
  // Projects set up by 1.x have no state file
  const isLegacy = (await readState(cwd)) === null && (await isLegacyFile(cwd, config));
  const expected = isLegacy ? legacyCommands(config) : config.lintStaged.config;
  await removeGeneratedJson(cwd, CONFIG_FILE, expected, dryRun);
}
