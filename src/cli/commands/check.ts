/**
 * `check` command — runs all quality tools (lint + format check + sonar)
 */
import { loadConfig } from '../../config/loader.js';
import { runEslint } from '../../adapters/eslint.js';
import { extractSonarResult } from '../../adapters/sonarqube.js';
import { checkFormatting } from '../../adapters/prettier.js';
import { printCheckResult } from '../../reporters/console.js';
import { logger } from '../../utils/logger.js';
import { exceedsMaxWarnings } from '../../utils/max-warnings.js';
import { createSpinner } from '../../utils/spinner.js';
import type { CheckResult, QuickLintConfig } from '../../types/index.js';

/** A tool that crashed has not checked anything, so the overall result cannot be a pass. */
function reportCrash(result: CheckResult, error: unknown): void {
  result.overall.success = false;
  logger.error(error instanceof Error ? error.message : String(error));
}

async function executeEslintCheck(config: QuickLintConfig, result: CheckResult): Promise<void> {
  if (!config.eslint.enabled && !config.sonarqube.enabled) return;

  const spinner = createSpinner('Running ESLint + SonarQube analysis...');
  spinner.start();
  try {
    result.eslint = await runEslint(config);
    result.overall.totalErrors += result.eslint.errorCount;
    result.overall.totalWarnings += result.eslint.warningCount;
    if (!result.eslint.success) result.overall.success = false;

    // Extract SonarQube results from the ESLint run (avoids running twice)
    if (config.sonarqube.enabled) {
      result.sonarqube = extractSonarResult(result.eslint);
    }

    spinner.succeed(
      `ESLint: ${result.eslint.errorCount} errors, ${result.eslint.warningCount} warnings`,
    );
  } catch (error) {
    spinner.fail('ESLint + SonarQube analysis failed');
    reportCrash(result, error);
  }
}

async function executePrettierCheck(config: QuickLintConfig, result: CheckResult): Promise<void> {
  if (!config.prettier.enabled) return;

  const spinner = createSpinner('Checking formatting...');
  spinner.start();
  try {
    result.prettier = await checkFormatting(config);
    if (!result.prettier.success) result.overall.success = false;
    spinner.succeed(
      result.prettier.success
        ? 'Formatting: all files are properly formatted'
        : `Formatting: ${result.prettier.unformattedFiles.length} files need formatting, ${result.prettier.failedFiles.length} could not be checked`,
    );
  } catch (error) {
    spinner.fail('Prettier check failed');
    reportCrash(result, error);
  }
}

export async function checkCommand(options: { maxWarnings?: number } = {}): Promise<void> {
  const config = await loadConfig();
  const startTime = Date.now();

  const result: CheckResult = {
    overall: {
      success: true,
      totalErrors: 0,
      totalWarnings: 0,
      duration: 0,
    },
  };

  await executeEslintCheck(config, result);
  await executePrettierCheck(config, result);

  if (exceedsMaxWarnings(result.overall.totalWarnings, options.maxWarnings)) {
    result.overall.success = false;
  }
  result.overall.duration = Date.now() - startTime;

  // Print combined report
  printCheckResult(result);

  if (!result.overall.success) {
    process.exitCode = 1;
  }
}
