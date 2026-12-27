/**
 * Install and remove packages with the package manager that the host project uses.
 */
import { execSync, type StdioOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { parseJsonObject, readTextIfExists } from './json-file.js';

type Name = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface PackageManager {
  name: Name;
  /** Arguments before the package names. */
  add: string[];
  remove: string[];
}

/** npm comes last, because running npm in another tool's project leaves a package-lock.json. */
const LOCKFILES: Array<[file: string, name: Name]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
];

/** Package names, version ranges and flags. Rules out anything a shell would expand. */
const SAFE_ARGUMENT = /^[\w@./^~<>=|* -]+$/;

async function readPackage(dir: string): Promise<Record<string, unknown>> {
  const text = await readTextIfExists(path.join(dir, 'package.json'));
  return (text === null ? null : parseJsonObject(text)) ?? {};
}

/** The project folder and its parents up to the root of the git repository. */
function getProjectDirs(cwd: string): string[] {
  const dirs = [cwd];
  while (!existsSync(path.join(dirs[dirs.length - 1], '.git'))) {
    const parent = path.dirname(dirs[dirs.length - 1]);
    // Not in a repository: lockfiles further up have nothing to do with this project
    if (parent === dirs[dirs.length - 1]) return [cwd];
    dirs.push(parent);
  }
  return dirs;
}

async function findManager(cwd: string): Promise<{ name: Name; isYarnClassic: boolean }> {
  for (const dir of getProjectDirs(cwd)) {
    const { packageManager } = await readPackage(dir);
    const declared = /^(npm|pnpm|yarn|bun)@(\d+)/.exec(String(packageManager));
    if (declared) {
      return { name: declared[1] as Name, isYarnClassic: declared[2] === '1' };
    }
    const lockfile = LOCKFILES.find(([file]) => existsSync(path.join(dir, file)));
    if (lockfile) {
      const [file, name] = lockfile;
      // Yarn 2 and later write this key to their lockfile
      const isModern = (await readTextIfExists(path.join(dir, file)))?.includes('\n__metadata:');
      return { name, isYarnClassic: !isModern };
    }
  }
  return { name: 'npm', isYarnClassic: false };
}

export async function detectPackageManager(cwd: string): Promise<PackageManager> {
  const { name, isYarnClassic } = await findManager(cwd);
  switch (name) {
    case 'pnpm': {
      // pnpm refuses to add packages to the root of a workspace without this flag
      const root = existsSync(path.join(cwd, 'pnpm-workspace.yaml')) ? ['-w'] : [];
      return { name, add: ['add', '-D', ...root], remove: ['remove'] };
    }
    case 'yarn': {
      // The same goes for Yarn 1. Later versions do not know the flag
      const root = isYarnClassic && (await readPackage(cwd)).workspaces ? ['-W'] : [];
      return { name, add: ['add', '-D', ...root], remove: ['remove', ...root] };
    }
    case 'bun':
      return { name, add: ['add', '-d'], remove: ['remove'] };
    default:
      return { name, add: ['install', '--save-dev'], remove: ['uninstall'] };
  }
}

/** A command line that the user can copy. */
export function formatCommand({ name }: PackageManager, args: string[]): string {
  return [name, ...args.map((arg) => (/^[\w@./-]+$/.test(arg) ? arg : `"${arg}"`))].join(' ');
}

/** Run the package manager in the host project. Throws when it fails. */
export function runPackageManager(
  cwd: string,
  { name }: PackageManager,
  args: string[],
  stdio: StdioOptions,
): void {
  const unsafe = args.find((arg) => !SAFE_ARGUMENT.test(arg));
  if (unsafe) throw new Error(`Refusing to pass this argument to ${name}: ${unsafe}`);

  // A shell is needed to run .cmd files on Windows. The quotes protect "^" and "||" in ranges
  execSync([name, ...args.map((arg) => `"${arg}"`)].join(' '), { cwd, stdio });
}
