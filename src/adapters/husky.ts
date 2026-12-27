/**
 * Husky adapter — programmatic git hooks setup
 *
 * Hook files are shared with the user: quicklint only adds and removes its own commands.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { defaultConfig } from '../config/defaults.js';
import type { QuickLintConfig } from '../types/index.js';
import { getGitConfig, runGit } from '../utils/git.js';
import { editJson, parseJsonObject, readTextIfExists } from '../utils/json-file.js';
import { logger } from '../utils/logger.js';
import { readState, updateState, type InitState } from '../utils/state.js';

const HUSKY_DIR = '.husky';
const HOOKS_PATH_KEY = 'core.hooksPath';
const PACKAGE_JSON = 'package.json';
const PREPARE_COMMAND = 'husky';

/** Older default commands and what replaced them. Husky already finds the project's commands. */
const RENAMED_COMMANDS: Record<string, string> = {
  'npx lint-staged': 'lint-staged',
  'npx quicklint commitlint --edit "$1"': 'quicklint commitlint --edit "$1"',
};

const removed = (dryRun: boolean): string => (dryRun ? 'Would remove' : 'Removed');

// ─── Hook file editing ──────────────────────────────────────

function findCommand(lines: string[], command: string): { start: number; length: number } | null {
  const wanted = command.split(/\r?\n/).map((line) => line.trim());
  const start = lines.findIndex((_, i) =>
    wanted.every((line, offset) => lines[i + offset]?.trim() === line),
  );
  return start === -1 ? null : { start, length: wanted.length };
}

export function addHookCommand(content: string, command: string): string {
  if (!content.trim()) return `#!/usr/bin/env sh\n${command}\n`;
  if (findCommand(content.split(/\r?\n/), command)) return content;
  return `${content.trimEnd()}\n${command}\n`;
}

export function removeHookCommand(content: string, command: string): string {
  const lines = content.split(/\r?\n/);
  const match = findCommand(lines, command);
  if (!match) return content;
  lines.splice(match.start, match.length);
  return lines.join('\n');
}

/** True when nothing but the shebang and husky's own bootstrap line is left. */
function isEmptyHook(content: string): boolean {
  return content
    .split(/\r?\n/)
    .every((line) => !line.trim() || line.startsWith('#!') || line.includes('/_/husky.sh'));
}

// ─── package.json "prepare" script ──────────────────────────

async function getPrepareScript(cwd: string): Promise<{ text: string; prepare?: string } | null> {
  const text = await readTextIfExists(path.join(cwd, PACKAGE_JSON));
  const pkg = text === null ? null : parseJsonObject(text);
  if (text === null || !pkg) return null;
  return { text, prepare: (pkg.scripts as Record<string, string> | undefined)?.prepare };
}

async function setPrepareScript(cwd: string, text: string, value?: string): Promise<void> {
  const updated = editJson(text, [{ path: ['scripts', 'prepare'], value }]);
  await fs.writeFile(path.join(cwd, PACKAGE_JSON), updated, 'utf8');
}

/**
 * Whether the project has husky. Without it, a "prepare" script that runs husky would make
 * every install fail.
 */
async function hasHusky(cwd: string): Promise<boolean> {
  try {
    createRequire(path.join(cwd, PACKAGE_JSON)).resolve('husky');
    return true;
  } catch {
    const text = await readTextIfExists(path.join(cwd, PACKAGE_JSON));
    const pkg = (text === null ? null : parseJsonObject(text)) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    } | null;
    return Boolean(pkg?.devDependencies?.husky ?? pkg?.dependencies?.husky);
  }
}

async function addPrepareScript(cwd: string): Promise<void> {
  const pkg = await getPrepareScript(cwd);
  if (!pkg || !(await hasHusky(cwd))) return;

  const subfolder = getSubfolder();
  if (subfolder) {
    if (!isHuskyActive(subfolder)) explainSubfolderSetup(subfolder);
    return;
  }

  if (!pkg.prepare) {
    await setPrepareScript(cwd, pkg.text, PREPARE_COMMAND);
    await updateState(cwd, (state) => {
      state.addedPrepareScript = true;
    });
    logger.success('Added "prepare": "husky" to package.json');
  } else if (!/\bhusky\b/.test(pkg.prepare)) {
    logger.warn('Your "prepare" script does not run husky. Add "husky" to it to share git hooks');
  }
}

// ─── Projects in a subfolder of the repository ──────────────

/** Path of the current directory in the git repository, like "apps/web". Empty at the root. */
function getSubfolder(): string {
  return runGit(['rev-parse', '--show-prefix']).trim().replace(/\/$/, '');
}

function getHooksPath(subfolder: string): string {
  return path.posix.join(subfolder, HUSKY_DIR, '_');
}

function isHuskyActive(subfolder: string): boolean {
  return getGitConfig(HOOKS_PATH_KEY) === getHooksPath(subfolder);
}

const quoteIfNeeded = (text: string, quote: string): string =>
  /^[\w@./-]+$/.test(text) ? text : `${quote}${text}${quote}`;

/** Husky only works from the root of the repository. */
function getSubfolderPrepare(subfolder: string): string {
  const root = subfolder.split('/').fill('..').join('/');
  return `cd ${root} && husky ${quoteIfNeeded(path.posix.join(subfolder, HUSKY_DIR), '"')}`;
}

/** Not done automatically: these hooks would run for every commit in the whole repository. */
function explainSubfolderSetup(subfolder: string): void {
  logger.warn(
    `Git hooks are not active, because this project is in a subfolder (${subfolder}) of the git repository`,
  );
  logger.info('To activate them for the whole repository, add this script to package.json:');
  logger.info(`  "prepare": ${JSON.stringify(getSubfolderPrepare(subfolder))}`);
  logger.info('Then run: npm run prepare');
}

/** Git runs hooks in the root of the repository, but the commands belong to the subfolder. */
function toSubfolderCommand(command: string, cwd: string, subfolder: string): string {
  // In a workspace, the commands may only be installed at the root, where npx finds them
  const isInstalledHere = existsSync(path.join(cwd, 'node_modules', '.bin'));
  const original = Object.keys(RENAMED_COMMANDS).find((name) =>
    command.startsWith(RENAMED_COMMANDS[name]),
  );
  const runnable = original && !isInstalledHere ? `npx ${command}` : command;
  return `cd ${quoteIfNeeded(subfolder, "'")}\n${runnable}`;
}

// ─── Configured hooks ───────────────────────────────────────

/**
 * The configured hooks, without the default commands of tools that are disabled.
 */
export function resolveHooks(config: QuickLintConfig): Record<string, string> {
  const { 'pre-commit': lintStaged, 'commit-msg': commitlint } = defaultConfig.husky.hooks;
  const hooks: Record<string, string> = {};

  for (const [name, configured] of Object.entries(config.husky.hooks)) {
    const command = RENAMED_COMMANDS[configured] ?? configured;
    if (command === lintStaged) {
      if (!config.lintStaged.enabled) continue;
      hooks[name] = config.lintStaged.concurrent ? command : `${command} --concurrent false`;
    } else if (command !== commitlint || config.commitlint.enabled) {
      hooks[name] = command;
    }
  }
  return hooks;
}

// ─── Setup ──────────────────────────────────────────────────

function isGitRepo(): boolean {
  try {
    runGit(['rev-parse', '--is-inside-work-tree']);
    return true;
  } catch {
    return false;
  }
}

/**
 * Activate Husky (sets git's core.hooksPath). Unlike `husky init`, plain `husky` does not
 * overwrite the pre-commit hook.
 */
function activateHusky(cwd: string): void {
  if (getSubfolder()) return;
  try {
    // Run the project's own husky directly, which is much faster than going through npx
    const entry = createRequire(path.join(cwd, PACKAGE_JSON)).resolve('husky');
    const bin = path.join(path.dirname(entry), 'bin.js');
    const output = execFileSync(process.execPath, [bin], {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
    // Husky exits with 0 and prints a message when it could not install
    if (output) logger.warn(`Git hooks are not active yet. Husky says: ${output}`);
  } catch {
    logger.warn('Could not run husky, so git hooks are not active. Install husky and re-run init');
  }
}

/**
 * Initialize Husky and install git hooks
 */
export async function setupHusky(config: QuickLintConfig): Promise<void> {
  if (!config.husky.enabled) {
    logger.info('Husky is disabled in config — removing quicklint hooks');
    await removeHusky(config);
    return;
  }

  if (!isGitRepo()) {
    logger.warn('Not a git repository — skipping Husky setup');
    logger.info('Run "git init" first, then "quicklint init" again');
    return;
  }

  const cwd = process.cwd();
  activateHusky(cwd);
  await addPrepareScript(cwd);
  await syncHooks(cwd, resolveHooks(config));
}

/** Write a hook file, or delete it when no commands are left in it. */
async function writeHook(hookPath: string, original: string, content: string): Promise<void> {
  if (content === original) return;
  const label = `${HUSKY_DIR}/${path.basename(hookPath)}`;
  if (isEmptyHook(content)) {
    await fs.rm(hookPath, { force: true });
    logger.success(`Removed hook: ${label}`);
  } else {
    await fs.writeFile(hookPath, content, { encoding: 'utf8', mode: 0o755 });
    logger.success(`${original ? 'Updated' : 'Created'} hook: ${label}`);
  }
}

/** Whether the user's own hook already runs the command through npx. */
function runsThroughNpx(content: string, command: string): boolean {
  return findCommand(content.split(/\r?\n/), `npx ${command}`) !== null;
}

/** Make the hook files contain exactly the given quicklint commands, plus the user's own. */
async function syncHooks(cwd: string, hooks: Record<string, string>): Promise<void> {
  const huskyDir = path.join(cwd, HUSKY_DIR);
  await fs.mkdir(huskyDir, { recursive: true });

  const recorded = (await readState(cwd))?.hooks ?? {};
  const next: InitState['hooks'] = {};
  const subfolder = getSubfolder();

  for (const name of new Set([...Object.keys(recorded), ...Object.keys(hooks)])) {
    const hookPath = path.join(huskyDir, name);
    const original = (await readTextIfExists(hookPath)) ?? '';
    const previous = recorded[name] ?? [];
    let command = hooks[name];
    const ownContent = previous.reduce((text, old) => removeHookCommand(text, old), original);
    // Hooks that were set up by hand may change the folder already
    if (
      command &&
      subfolder &&
      !ownContent.split('\n').some((line) => line.trim().startsWith('cd '))
    ) {
      command = toSubfolderCommand(command, cwd, subfolder);
    }

    // Drop commands from an earlier config
    const cleaned = previous
      .filter((old) => old !== command)
      .reduce((text, old) => removeHookCommand(text, old), original);
    const isRunByUser = command !== undefined && runsThroughNpx(cleaned, command);
    const content = command && !isRunByUser ? addHookCommand(cleaned, command) : cleaned;

    // A command that was already there and not recorded belongs to the user
    if (command && !isRunByUser && (content !== cleaned || previous.includes(command))) {
      next[name] = [command];
    }
    await writeHook(hookPath, original, content);
  }

  await updateState(cwd, (state) => {
    state.hooks = next;
  });
}

// ─── Removal ────────────────────────────────────────────────

/** Projects set up by quicklint 1.x have no state file, so use the commands it would have added. */
function legacyHooks(config: QuickLintConfig): InitState['hooks'] {
  const hooks: InitState['hooks'] = {};
  for (const source of [defaultConfig.husky.hooks, resolveHooks(config)]) {
    for (const [name, command] of Object.entries(source)) {
      const isDefault = Object.values(RENAMED_COMMANDS).some((known) => command.startsWith(known));
      const commands = isDefault ? [`npx ${command}`, command] : [command];
      hooks[name] = [...new Set([...(hooks[name] ?? []), ...commands])];
    }
  }
  return hooks;
}

/** Take over the hooks and "prepare" script of a project that was set up by quicklint 1.x. */
export async function adoptLegacyHooks(cwd: string, config: QuickLintConfig): Promise<void> {
  const hooks: InitState['hooks'] = {};
  for (const [name, commands] of Object.entries(legacyHooks(config))) {
    const lines = ((await readTextIfExists(path.join(cwd, HUSKY_DIR, name))) ?? '').split(/\r?\n/);
    const present = commands.filter((command) => findCommand(lines, command));
    if (present.length > 0) hooks[name] = present;
  }
  const prepare = (await getPrepareScript(cwd))?.prepare;
  await updateState(cwd, (state) => {
    state.hooks = hooks;
    state.addedPrepareScript = prepare === PREPARE_COMMAND;
  });
}

/**
 * Remove quicklint's commands from one hook file.
 *
 * @returns whether the file has other content and was kept
 */
async function cleanHook(hookPath: string, commands: string[], dryRun: boolean): Promise<boolean> {
  const label = `${HUSKY_DIR}/${path.basename(hookPath)}`;
  const original = await fs.readFile(hookPath, 'utf8');
  const content = commands.reduce((text, command) => removeHookCommand(text, command), original);

  if (isEmptyHook(content)) {
    if (!dryRun) await fs.rm(hookPath);
    logger.success(`${removed(dryRun)} hook: ${label}`);
    return false;
  }
  if (content !== original) {
    if (!dryRun) await fs.writeFile(hookPath, content, 'utf8');
    logger.success(`${removed(dryRun)} the quicklint command from ${label}`);
  }
  return true;
}

/**
 * Remove quicklint's commands from the git hooks. Hooks with other content are kept.
 *
 * @returns whether Husky is no longer needed, because no hooks are left
 */
export async function removeHusky(
  config: QuickLintConfig = defaultConfig,
  dryRun = false,
): Promise<boolean> {
  const cwd = process.cwd();
  const huskyDir = path.join(cwd, HUSKY_DIR);
  const state = await readState(cwd);
  const managed = state?.hooks ?? legacyHooks(config);

  // An empty list also covers a missing directory
  const entries = await fs.readdir(huskyDir).catch(() => [] as string[]);
  const kept: string[] = [];
  for (const name of entries.filter((entry) => entry !== '_')) {
    const isKept =
      !managed[name] || (await cleanHook(path.join(huskyDir, name), managed[name], dryRun));
    if (isKept) kept.push(name);
  }

  const isUnused = kept.length === 0;
  if (isUnused) {
    if (entries.length > 0) await removeHuskyDir(huskyDir, dryRun);
    // Projects set up by 1.x have no state file, but always got the script from `husky init`
    const scripts = (state?.addedPrepareScript ?? true) ? [PREPARE_COMMAND] : [];
    // Added by the user, but on quicklint's instructions
    if (isGitRepo() && getSubfolder()) scripts.push(getSubfolderPrepare(getSubfolder()));
    await removePrepareScript(cwd, scripts, dryRun);
  } else {
    logger.info(`Kept your own files in ${HUSKY_DIR}/: ${kept.join(', ')}`);
  }

  if (state && !dryRun) {
    await updateState(cwd, (current) => {
      current.hooks = {};
      if (isUnused) current.addedPrepareScript = false;
    });
  }
  return isUnused;
}

async function removeHuskyDir(huskyDir: string, dryRun: boolean): Promise<void> {
  if (!dryRun) {
    await fs.rm(huskyDir, { recursive: true, force: true });
    unsetHooksPath();
  }
  logger.success(`${removed(dryRun)} ${HUSKY_DIR} directory`);
}

/** Give control back to .git/hooks, which git ignores while core.hooksPath points to husky. */
function unsetHooksPath(): void {
  try {
    if (runGit(['config', '--local', HOOKS_PATH_KEY]).trim() === getHooksPath(getSubfolder())) {
      runGit(['config', '--local', '--unset', HOOKS_PATH_KEY]);
    }
  } catch {
    // Not a git repository, or the option was not set
  }
}

async function removePrepareScript(cwd: string, known: string[], dryRun: boolean): Promise<void> {
  const pkg = await getPrepareScript(cwd);
  if (!pkg?.prepare || !known.includes(pkg.prepare)) return;
  if (!dryRun) await setPrepareScript(cwd, pkg.text);
  logger.success(`${removed(dryRun)} the "prepare" script from ${PACKAGE_JSON}`);
}
