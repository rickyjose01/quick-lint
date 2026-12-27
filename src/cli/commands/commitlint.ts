/**
 * `commitlint` command — validates a commit message file (used by the commit-msg hook)
 */
import { lintCommitMessageFromFile } from '../../adapters/commitlint.js';
import { loadConfig } from '../../config/loader.js';
import { logger } from '../../utils/logger.js';

export async function commitlintCommand(messageFile: string): Promise<void> {
  const config = await loadConfig();
  const result = await lintCommitMessageFromFile(config, messageFile);

  if (result.valid) {
    for (const warning of result.warnings) logger.warn(`  ${warning}`);
    logger.success('Commit message is valid');
    return;
  }

  logger.error('Commit message does not follow conventions:');
  for (const error of result.errors) logger.error(`  ${error}`);
  for (const warning of result.warnings) logger.warn(`  ${warning}`);
  logger.blank();
  logger.info('Expected format: type(scope): subject');
  logger.info('Examples: feat(auth): add login page');
  logger.info('          fix(api): handle null response');
  process.exitCode = 1;
}
