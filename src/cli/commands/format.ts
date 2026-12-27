/**
 * `format` command — runs Prettier on the project
 */
import { loadConfig } from '../../config/loader.js';
import {
  checkFormatting,
  formatFiles,
  logFormatFailures,
  type FormatOptions,
} from '../../adapters/prettier.js';
import { logger } from '../../utils/logger.js';
import { withSpinner } from '../../utils/spinner.js';

const MAX_LISTED_FILES = 20;

export async function formatCommand(options: FormatOptions & { check?: boolean }): Promise<void> {
  const config = await loadConfig();
  const { check, ...formatOptions } = options;

  const scope = options.staged ? 'staged files' : 'files';
  const result = check
    ? await withSpinner(`Checking formatting of ${scope}`, async () =>
        checkFormatting(config, formatOptions),
      )
    : await withSpinner(`Formatting ${scope}`, async () => formatFiles(config, formatOptions));

  logger.blank();
  logFormatFailures(result.failedFiles);
  if (!result.success) process.exitCode = 1;

  if (check) {
    const { unformattedFiles } = result;
    if (result.success) {
      logger.success('All files are properly formatted ✨');
    } else if (unformattedFiles.length > 0) {
      logger.warn(`${unformattedFiles.length} file(s) need formatting:`);
      for (const file of unformattedFiles.slice(0, MAX_LISTED_FILES)) logger.info(`  ${file}`);
      if (unformattedFiles.length > MAX_LISTED_FILES) {
        logger.info(`  ... and ${unformattedFiles.length - MAX_LISTED_FILES} more`);
      }
      logger.blank();
      logger.info('Run `quicklint format` to fix them.');
    }
  }

  logger.blank();
}
