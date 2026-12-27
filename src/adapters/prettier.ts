/**
 * Prettier adapter — runs Prettier via Node.js API
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { FormatFailure, QuickLintConfig, PrettierResult } from '../types/index.js';
import { logger } from '../utils/logger.js';
import { convertsLineEndings, getStagedFiles } from '../utils/git.js';

export interface FormatOptions {
  /** Only process staged files. */
  staged?: boolean;
  /** Only process these files and folders, relative to the current directory. */
  files?: string[];
}

/**
 * Dynamically import prettier. Throws a helpful error if not installed.
 */
async function loadPrettier(): Promise<typeof import('prettier')> {
  try {
    return await import('prettier');
  } catch {
    throw new Error('prettier is not installed. Install it with: npm install --save-dev prettier');
  }
}

/**
 * Extract Prettier-specific options from the quicklint config.
 * Strips the `enabled` flag so the result can be passed directly to Prettier.
 */
export function buildPrettierConfig(config: QuickLintConfig): Record<string, unknown> {
  const prettierOpts = { ...config.prettier };
  delete (prettierOpts as { enabled?: boolean }).enabled;
  return prettierOpts;
}

const FORMATTABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  ...['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts'],
  ...['.css', '.scss', '.less'],
  ...['.json', '.jsonc'],
  ...['.md', '.mdx'],
  ...['.yml', '.yaml'],
  ...['.html', '.htm'],
  ...['.graphql', '.gql'],
]);

/**
 * Directories and files that should always be ignored during formatting.
 */
const IGNORE_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  'build',
  '.next',
  'coverage',
  '.git',
  '.husky',
]);

const IGNORE_FILES: ReadonlySet<string> = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  '.quicklint-state.json',
]);

/** Same as the Prettier CLI. */
const IGNORE_PATHS = ['.gitignore', '.prettierignore'];

function isFormattableFile(filePath: string): boolean {
  const name = path.basename(filePath);
  if (IGNORE_FILES.has(name)) return false;
  if (name.endsWith('.min.js') || name.endsWith('.min.css')) return false;
  return FORMATTABLE_EXTENSIONS.has(path.extname(name));
}

/**
 * Recursively walk a directory and collect formattable files.
 */
async function collectFormattableFiles(dir: string, ignoredDir: string): Promise<string[]> {
  const results: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name) || fullPath === ignoredDir) continue;
      results.push(...(await collectFormattableFiles(fullPath, ignoredDir)));
    } else if (entry.isFile() && isFormattableFile(fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

/** Replace folders by the formattable files in them. */
async function expandFolders(paths: string[], ignoredDir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of paths) {
    // A missing file is reported later, together with files that cannot be parsed
    const stats = await fs.stat(entry).catch(() => null);
    if (stats?.isDirectory()) files.push(...(await collectFormattableFiles(entry, ignoredDir)));
    else files.push(entry);
  }
  return [...new Set(files)];
}

/**
 * Resolve the files to process based on the provided options.
 */
async function resolveFiles(
  config: QuickLintConfig,
  cwd: string,
  options: FormatOptions,
): Promise<string[]> {
  // Generated reports are not source files
  const reportDir = path.resolve(cwd, config.sonarqube.report.outputDir);
  if (options.files?.length) {
    const paths = options.files.map((file) => path.resolve(cwd, file));
    return expandFolders(paths, reportDir);
  }
  if (options.staged) {
    return getStagedFiles()
      .filter(isFormattableFile)
      .map((file) => path.resolve(cwd, file));
  }
  return collectFormattableFiles(cwd, reportDir);
}

/**
 * Format each file in memory and pass the result to `onUnformatted` when it differs.
 */
async function processFiles(
  config: QuickLintConfig,
  options: FormatOptions,
  onUnformatted: (filePath: string, formatted: string) => Promise<void>,
): Promise<PrettierResult> {
  const startTime = Date.now();
  const result: PrettierResult = {
    success: true,
    unformattedFiles: [],
    failedFiles: [],
    totalFiles: 0,
    duration: 0,
  };
  if (!config.prettier.enabled) return result;

  const cwd = process.cwd();
  const prettier = await loadPrettier();
  const prettierConfig = buildPrettierConfig(config);
  const fileInfoOptions = {
    ignorePath: IGNORE_PATHS.map((name) => path.join(cwd, name)),
    // The options come from the quicklint config, so do not load prettier.config.* files
    resolveConfig: false,
  };

  // Git for Windows checks files out with CRLF, and commits them with LF again
  const ignoreCrlf = prettierConfig.endOfLine === 'lf' && convertsLineEndings();
  const isFormatted = (content: string, formatted: string): boolean =>
    formatted === content || (ignoreCrlf && formatted === content.replaceAll('\r\n', '\n'));

  for (const filePath of await resolveFiles(config, cwd, options)) {
    const relativePath = path.relative(cwd, filePath);
    try {
      const { ignored, inferredParser } = await prettier.getFileInfo(filePath, fileInfoOptions);
      if (ignored || !inferredParser) continue;

      result.totalFiles++;
      const content = await fs.readFile(filePath, 'utf8');
      const formatted = await prettier.format(content, { ...prettierConfig, filepath: filePath });
      if (!isFormatted(content, formatted)) {
        await onUnformatted(filePath, formatted);
        result.unformattedFiles.push(relativePath);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.failedFiles.push({ filePath: relativePath, error: message.split('\n')[0] });
    }
  }

  result.duration = Date.now() - startTime;
  return result;
}

/** Log files that Prettier could not process. */
export function logFormatFailures(failures: FormatFailure[]): void {
  for (const { filePath, error } of failures) logger.error(`${filePath}: ${error}`);
}

/**
 * Check formatting without writing. Files that cannot be parsed make the check fail.
 */
export async function checkFormatting(
  config: QuickLintConfig,
  options: FormatOptions = {},
): Promise<PrettierResult> {
  const result = await processFiles(config, options, async () => {});
  result.success = result.unformattedFiles.length === 0 && result.failedFiles.length === 0;
  return result;
}

/**
 * Format files with Prettier (writes changes to disk).
 */
export async function formatFiles(
  config: QuickLintConfig,
  options: FormatOptions = {},
): Promise<PrettierResult> {
  const result = await processFiles(config, options, async (filePath, formatted) =>
    fs.writeFile(filePath, formatted, 'utf8'),
  );
  result.success = result.failedFiles.length === 0;

  if (result.unformattedFiles.length > 0) {
    logger.success(`Formatted ${result.unformattedFiles.length} file(s)`);
  } else if (result.success) {
    logger.success('All files are properly formatted');
  }
  return result;
}
