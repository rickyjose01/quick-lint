import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after } from 'node:test';
import { defaultConfig } from '../src/config/defaults.js';
import { mergeConfig } from '../src/config/loader.js';
import type { QuickLintConfig } from '../src/types/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const startDir = process.cwd();
const created: string[] = [];

after(() => {
  process.chdir(startDir);
  for (const dir of created) fs.rmSync(dir, { recursive: true, force: true });
});

/** Create a temporary project from a map of file names to contents. */
export function createProject(files: Record<string, string>): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quicklint-test-')));
  created.push(dir);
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
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
}

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Run the CLI from source in the given directory. */
export function runCli(dir: string, ...args: string[]): CliResult {
  const cli = path.join(ROOT, 'src', 'cli', 'index.ts');
  return spawnSync(process.execPath, ['--import', TSX, cli, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
}

/** The default config with overrides, merged the way the loader does it. */
export function configWith(overrides: Record<string, unknown>): QuickLintConfig {
  return mergeConfig(defaultConfig, overrides);
}
