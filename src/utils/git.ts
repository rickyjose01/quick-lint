/**
 * Git utilities — shared helpers for git operations
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** System-owned directories where git is normally installed. These are searched first. */
function getSystemDirs(): string[] {
  if (process.platform === 'win32') {
    return [
      path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'cmd'),
      'C:\\Program Files\\Git\\cmd',
    ];
  }
  return ['/usr/local/bin', '/usr/bin', '/bin', '/opt/homebrew/bin'];
}

/**
 * Directories from PATH. Relative entries and entries inside the project are skipped, so that
 * a repository cannot supply its own `git` executable.
 */
function getPathDirs(): string[] {
  const cwd = process.cwd();
  return (process.env['PATH'] ?? '').split(path.delimiter).filter((dir) => {
    if (!path.isAbsolute(dir)) return false;
    const relative = path.relative(cwd, dir);
    return relative.startsWith('..') || path.isAbsolute(relative);
  });
}

let gitExecutable: string | undefined;

function findGitExecutable(): string {
  if (gitExecutable) return gitExecutable;
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  gitExecutable = [...getSystemDirs(), ...getPathDirs()]
    .map((dir) => path.join(dir, name))
    .find((candidate) => fs.existsSync(candidate));
  if (!gitExecutable) throw new Error('git was not found. Install git and make sure it is in PATH');
  return gitExecutable;
}

/** Run git in the current directory and return its output. Throws when git fails. */
export function runGit(args: string[]): string {
  return execFileSync(findGitExecutable(), args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Read a git option. Returns `undefined` when it is not set, or when git is not available. */
export function getGitConfig(key: string): string | undefined {
  try {
    return runGit(['config', '--get', key]).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Root folder of the repository, or `undefined` outside of one. */
export function getGitRoot(): string | undefined {
  try {
    return runGit(['rev-parse', '--show-toplevel']).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Whether git replaces LF by CRLF on checkout, and CRLF by LF on commit. */
export function convertsLineEndings(): boolean {
  return getGitConfig('core.autocrlf') === 'true';
}

/**
 * Get the staged files below the current directory, relative to it.
 * Throws when git fails, so that a broken setup is not mistaken for "nothing staged".
 */
export function getStagedFiles(): string[] {
  try {
    return runGit(['diff', '--cached', '--name-only', '--relative', '-z', '--diff-filter=ACMR'])
      .split('\0')
      .filter(Boolean);
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    const reason = stderr || (error instanceof Error ? error.message : String(error));
    throw new Error(`Could not list staged files: ${reason}`);
  }
}
