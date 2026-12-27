import { execFile, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultConfig } from '../src/config/defaults.js';
import { mergeConfig } from '../src/config/loader.js';
import type { QuickLintConfig } from '../src/types/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

/** Set and cleaned up by scripts/test.mjs. */
const PROJECTS = process.env['QUICKLINT_TEST_DIR'] ?? os.tmpdir();

/** Create a temporary project from a map of file names to contents. */
export function createProject(files: Record<string, string>): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(PROJECTS, 'project-')));
  writeFiles(dir, files);
  return dir;
}

export function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
}

/** Create a temporary project and make it the current directory. */
export function enterProject(files: Record<string, string>): string {
  const dir = createProject(files);
  process.chdir(dir);
  return dir;
}

export function read(dir: string, name: string): string {
  return fs.readFileSync(path.join(dir, name), 'utf8');
}

export function exists(dir: string, name: string): boolean {
  return fs.existsSync(path.join(dir, name));
}

export function git(dir: string, ...args: string[]): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests run in a trusted environment
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
}

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Run the CLI from source in the given directory. */
export async function runCli(dir: string, ...args: string[]): Promise<CliResult>;
export async function runCli(
  dir: string,
  args: string[],
  env: Record<string, string>,
): Promise<CliResult>;
export async function runCli(dir: string, ...params: unknown[]): Promise<CliResult> {
  const [args, env] = Array.isArray(params[0])
    ? (params as [string[], Record<string, string>])
    : [params as string[], {}];
  const cli = path.join(ROOT, 'src', 'cli', 'index.ts');
  const options = { cwd: dir, env: { ...process.env, NO_COLOR: '1', ...env } };
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      ['--import', TSX, cli, ...args],
      options,
      (_error, stdout, stderr) => resolve({ status: child.exitCode, stdout, stderr }),
    );
  });
}

/** The default config with overrides, merged the way the loader does it. */
export function configWith(overrides: Record<string, unknown>): QuickLintConfig {
  return mergeConfig(defaultConfig, overrides);
}
