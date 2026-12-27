/**
 * Configuration loader — uses cosmiconfig to find and merge quicklint config
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { cosmiconfig } from 'cosmiconfig';
import { deepMerge } from '../utils/merge.js';
import { defaultConfig } from './defaults.js';
import { validateConfig } from './schema.js';
import { parseJsonObject, readTextIfExists } from '../utils/json-file.js';
import { logger } from '../utils/logger.js';
import type { QuickLintConfig } from '../types/index.js';

const MODULE_NAME = 'quicklint';
const PACKAGE_JSON = 'package.json';

/** Config file names, in order of precedence. */
export const CONFIG_FILES = [
  `${MODULE_NAME}.config.js`,
  `${MODULE_NAME}.config.cjs`,
  `${MODULE_NAME}.config.mjs`,
  `${MODULE_NAME}.config.json`,
  `.${MODULE_NAME}rc`,
  `.${MODULE_NAME}rc.json`,
  `.${MODULE_NAME}rc.js`,
  `.${MODULE_NAME}rc.cjs`,
];

/** Names that look supported. Ignoring them would silently check against the defaults. */
const UNSUPPORTED_FILES = ['ts', 'mts', 'cts'].map((ext) => `${MODULE_NAME}.config.${ext}`);

function rejectUnsupportedConfig(cwd: string): void {
  const name = UNSUPPORTED_FILES.find((file) => existsSync(path.join(cwd, file)));
  if (name) {
    throw new Error(
      `${name} is not supported. Rename it to ${MODULE_NAME}.config.mjs and remove the types from it`,
    );
  }
}

const explorer = cosmiconfig(MODULE_NAME, {
  searchPlaces: [...CONFIG_FILES, PACKAGE_JSON],
});

const cache = new Map<string, QuickLintConfig>();

/**
 * Name of the file in `cwd` that holds the quicklint config, without loading it.
 * Throws when there is only a config in a format that is not supported.
 */
export async function findConfigFile(cwd: string): Promise<string | null> {
  for (const name of CONFIG_FILES) {
    if ((await readTextIfExists(path.join(cwd, name))) !== null) return name;
  }
  const pkg = await readTextIfExists(path.join(cwd, PACKAGE_JSON));
  if (pkg !== null && parseJsonObject(pkg)?.[MODULE_NAME]) return PACKAGE_JSON;
  rejectUnsupportedConfig(cwd);
  return null;
}

/**
 * Merge a user config into a base config. Arrays replace the base value, except for
 * `eslint.ignorePatterns`, which is additive: nobody wants to lint node_modules.
 */
export function mergeConfig(base: QuickLintConfig, userConfig: object): QuickLintConfig {
  const merged = deepMerge(structuredClone(base), userConfig);
  merged.eslint.ignorePatterns = [
    ...new Set([...base.eslint.ignorePatterns, ...merged.eslint.ignorePatterns]),
  ];
  return merged;
}

/** Validate a loaded config and apply it to the defaults. Throws when it is invalid. */
function resolveConfig(userConfig: unknown, filePath: string): QuickLintConfig {
  const { errors, warnings } = validateConfig(userConfig);
  for (const warning of warnings) logger.notice(`${path.basename(filePath)}: ${warning}`);
  if (errors.length > 0) {
    throw new Error(`Invalid config in ${filePath}:\n  - ${errors.join('\n  - ')}`);
  }
  return mergeConfig(defaultConfig, userConfig as object);
}

/** Line of the error in a JavaScript config. Errors from `import()` do not say where it is. */
function findErrorLine(filePath: string, error: Error): string | undefined {
  if (error.name === 'SyntaxError') {
    try {
      execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
    } catch (failure) {
      // The first line of the output is "<file>:<line>"
      const output = String((failure as { stderr?: Buffer }).stderr);
      return /^.*:(\d+)\r?\n/.exec(output)?.[1];
    }
  }
  const frame = error.stack?.split('\n').find((line) => line.includes(path.basename(filePath)));
  return frame && /:(\d+):\d+\)?$/.exec(frame.trim())?.[1];
}

export function describeConfigError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { filepath } = error as { filepath?: string };
  // Errors in JSON and YAML files already name the file
  if (!filepath || error.message.includes(filepath)) return error.message;
  const position = [filepath, findErrorLine(filepath, error)].filter(Boolean).join(':');
  return `${error.message}\n  in ${position}`;
}

async function readConfig<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    throw new Error(`Could not load the quicklint config: ${describeConfigError(error)}`, {
      cause: error,
    });
  }
}

/**
 * Load the quicklint config by searching for config files and merging with defaults.
 *
 * Throws when the config is broken: silently using the defaults would check the project
 * against the wrong rules. Messages go to stderr, because this also runs inside ESLint, whose
 * stdout may be parsed by other tools.
 */
export async function loadConfig(cwd: string = process.cwd()): Promise<QuickLintConfig> {
  const cached = cache.get(cwd);
  if (cached) return cached;

  const result = await readConfig(async () => explorer.search(cwd));
  if (result && !result.isEmpty) {
    logger.notice(`Config loaded from ${result.filepath}`);
  } else {
    rejectUnsupportedConfig(cwd);
    logger.notice('No config found — using defaults');
  }

  const config =
    result && !result.isEmpty
      ? resolveConfig(result.config, result.filepath)
      : structuredClone(defaultConfig);
  cache.set(cwd, config);
  return config;
}

/**
 * Clear the cached config (useful for testing)
 */
export function clearConfigCache(): void {
  cache.clear();
  explorer.clearCaches();
}

/**
 * Load config from a specific file path
 */
export async function loadConfigFromFile(filePath: string): Promise<QuickLintConfig> {
  const result = await readConfig(async () => explorer.load(filePath));
  return result && !result.isEmpty
    ? resolveConfig(result.config, result.filepath)
    : structuredClone(defaultConfig);
}
