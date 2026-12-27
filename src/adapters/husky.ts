/**
 * Husky adapter — programmatic git hooks setup
 *
 * Hook files are shared with the user: quicklint only adds and removes its own commands.
 */
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { defaultConfig } from '../config/defaults.js';
import type { QuickLintConfig } from '../types/index.js';
import { runGit } from '../utils/git.js';
import { editJson, parseJsonObject, readTextIfExists } from '../utils/json-file.js';
import { logger } from '../utils/logger.js';
import { readState, updateState, type InitState } from '../utils/state.js';

const HUSKY_DIR = '.husky';
const HOOKS_PATH = `${HUSKY_DIR}/_`;
const PREPARE_COMMAND = 'husky';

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
  const text = await readTextIfExists(path.join(cwd, 'package.json'));
  const pkg = text === null ? null : parseJsonObject(text);
  if (text === null || !pkg) return null;
  return { text, prepare: (pkg.scripts as Record<string, string> | undefined)?.prepare };
}

async function setPrepareScript(cwd: string, text: string, value?: string): Promise<void> {
  const updated = editJson(text, [{ path: ['scripts', 'prepare'], value }]);
  await fs.writeFile(path.join(cwd, 'package.json'), updated, 'utf8');
}

async function addPrepareScript(cwd: string): Promise<void> {
  const pkg = await getPrepareScript(cwd);
  if (!pkg) return;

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
  try {
    // Run the project's own husky directly, which is much faster than going through npx
    const entry = createRequire(path.join(cwd, 'package.json')).resolve('husky');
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
  await syncHooks(cwd, config.husky.hooks);
}

/** Make the hook files contain exactly the given quicklint commands, plus the user's own. */
async function syncHooks(cwd: string, hooks: Record<string, string>): Promise<void> {
  const huskyDir = path.join(cwd, HUSKY_DIR);
  await fs.mkdir(huskyDir, { recursive: true });

  const recorded = (await readState(cwd))?.hooks ?? {};
  const next: InitState['hooks'] = {};

  for (const name of new Set([...Object.keys(recorded), ...Object.keys(hooks)])) {
    const hookPath = path.join(huskyDir, name);
    const original = (await readTextIfExists(hookPath)) ?? '';
    const command = hooks[name];
    const previous = recorded[name] ?? [];

    // Drop commands from an earlier config
    let content = previous
      .filter((old) => old !== command)
      .reduce((text, old) => removeHookCommand(text, old), original);

    if (command) {
      const withCommand = addHookCommand(content, command);
      // A command that was already there and not recorded belongs to the user
      if (withCommand !== content || previous.includes(command)) next[name] = [command];
      content = withCommand;
    }

    if (content === original) continue;
    if (isEmptyHook(content)) {
      await fs.rm(hookPath, { force: true });
      logger.success(`Removed hook: ${HUSKY_DIR}/${name}`);
    } else {
      await fs.writeFile(hookPath, content, { encoding: 'utf8', mode: 0o755 });
      logger.success(`${original ? 'Updated' : 'Created'} hook: ${HUSKY_DIR}/${name}`);
    }
  }

  await updateState(cwd, (state) => {
    state.hooks = next;
  });
}

// ─── Removal ────────────────────────────────────────────────

/** Projects set up by quicklint 1.x have no state file, so use the commands it would have added. */
function legacyHooks(config: QuickLintConfig): InitState['hooks'] {
  const hooks: InitState['hooks'] = {};
  for (const source of [defaultConfig.husky.hooks, config.husky.hooks]) {
    for (const [name, command] of Object.entries(source)) {
      hooks[name] = [...new Set([...(hooks[name] ?? []), command])];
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
    if (!managed[name]) {
      kept.push(name);
      continue;
    }
    const hookPath = path.join(huskyDir, name);
    const original = await fs.readFile(hookPath, 'utf8');
    const content = managed[name].reduce(removeHookCommand, original);

    if (isEmptyHook(content)) {
      if (!dryRun) await fs.rm(hookPath);
      logger.success(`${dryRun ? 'Would remove' : 'Removed'} hook: ${HUSKY_DIR}/${name}`);
    } else {
      kept.push(name);
      if (content !== original) {
        if (!dryRun) await fs.writeFile(hookPath, content, 'utf8');
        const action = dryRun ? 'Would remove' : 'Removed';
        logger.success(`${action} the quicklint command from ${HUSKY_DIR}/${name}`);
      }
    }
  }

  if (!dryRun && state) {
    await updateState(cwd, (current) => {
      current.hooks = {};
    });
  }

  if (kept.length > 0) {
    logger.info(`Kept your own files in ${HUSKY_DIR}/: ${kept.join(', ')}`);
    return false;
  }

  await deactivateHusky(cwd, { state, dryRun, hasDirectory: entries.length > 0 });
  return true;
}

/** Undo what activating Husky did: the directory, git's hooks path and the "prepare" script. */
async function deactivateHusky(
  cwd: string,
  options: { state: InitState | null; dryRun: boolean; hasDirectory: boolean },
): Promise<void> {
  const { state, dryRun, hasDirectory } = options;
  const pkg = await getPrepareScript(cwd);
  const addedPrepare = state ? state.addedPrepareScript : true;
  const removePrepare = addedPrepare && pkg?.prepare === PREPARE_COMMAND;

  if (!dryRun) {
    await fs.rm(path.join(cwd, HUSKY_DIR), { recursive: true, force: true });
    try {
      // Without this, git would keep ignoring .git/hooks
      if (runGit(['config', '--local', 'core.hooksPath']).trim() === HOOKS_PATH) {
        runGit(['config', '--local', '--unset', 'core.hooksPath']);
      }
    } catch {
      // Not a git repository, or hooksPath was not set
    }
    if (removePrepare && pkg) {
      await setPrepareScript(cwd, pkg.text);
      if (state) {
        await updateState(cwd, (current) => {
          current.addedPrepareScript = false;
        });
      }
    }
  }

  const action = dryRun ? 'Would remove' : 'Removed';
  if (hasDirectory) logger.success(`${action} ${HUSKY_DIR} directory`);
  if (removePrepare) logger.success(`${action} "prepare": "husky" from package.json`);
}
