/**
 * Lint-staged adapter
 */
import type { QuickLintConfig } from '../types/index.js';
import { removeGeneratedJson, writeGeneratedJson } from '../utils/generated-file.js';
import { logger } from '../utils/logger.js';

const CONFIG_FILE = '.lintstagedrc.json';

/**
 * Write .lintstagedrc.json
 */
export async function setupLintStaged(config: QuickLintConfig): Promise<void> {
  if (!config.lintStaged.enabled) {
    logger.info('Lint-staged is disabled');
    await removeLintStaged(config);
    return;
  }
  await writeGeneratedJson(process.cwd(), CONFIG_FILE, config.lintStaged.config, config);
}

/**
 * Remove the generated lint-staged config
 */
export async function removeLintStaged(config: QuickLintConfig, dryRun = false): Promise<void> {
  await removeGeneratedJson(process.cwd(), CONFIG_FILE, config.lintStaged.config, dryRun);
}
