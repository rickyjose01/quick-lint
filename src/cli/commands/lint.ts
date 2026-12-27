/* eslint-disable no-console */
/**
 * `lint` command — runs ESLint + SonarJS on the project
 */
import { loadConfig } from '../../config/loader.js';
import { runEslint } from '../../adapters/eslint.js';
import { isSonarRule } from '../../adapters/sonarqube.js';
import { logger } from '../../utils/logger.js';
import { exceedsMaxWarnings } from '../../utils/max-warnings.js';
import { withSpinner } from '../../utils/spinner.js';
import type { FileResult } from '../../types/index.js';
import chalk from 'chalk';

function countSeverities(messages: FileResult['messages']) {
  let errors = 0;
  let warnings = 0;
  for (const m of messages) {
    if (m.severity === 'error') errors++;
    else warnings++;
  }
  return { errors, warnings };
}

/**
 * Partition file results into ESLint-only and SonarQube-only buckets.
 * Each file may appear in both buckets if it has both types of issues.
 */
function partitionResults(files: FileResult[]): {
  eslintFiles: FileResult[];
  sonarFiles: FileResult[];
  eslintErrors: number;
  eslintWarnings: number;
  sonarErrors: number;
  sonarWarnings: number;
} {
  const eslintFiles: FileResult[] = [];
  const sonarFiles: FileResult[] = [];
  let eslintErrors = 0;
  let eslintWarnings = 0;
  let sonarErrors = 0;
  let sonarWarnings = 0;

  for (const file of files) {
    const eslintMsgs = file.messages.filter((m) => !isSonarRule(m.ruleId));
    const sonarMsgs = file.messages.filter((m) => isSonarRule(m.ruleId));

    if (eslintMsgs.length > 0) {
      eslintFiles.push({ filePath: file.filePath, messages: eslintMsgs });
      const counts = countSeverities(eslintMsgs);
      eslintErrors += counts.errors;
      eslintWarnings += counts.warnings;
    }

    if (sonarMsgs.length > 0) {
      sonarFiles.push({ filePath: file.filePath, messages: sonarMsgs });
      const counts = countSeverities(sonarMsgs);
      sonarErrors += counts.errors;
      sonarWarnings += counts.warnings;
    }
  }

  return { eslintFiles, sonarFiles, eslintErrors, eslintWarnings, sonarErrors, sonarWarnings };
}

/**
 * Print a section of lint results with a header.
 */
function printSection(header: string, icon: string, files: FileResult[]): void {
  console.log(chalk.bold(`${icon}  ${header}`));
  console.log(chalk.dim('─'.repeat(50)));

  for (const file of files) {
    const relativePath = file.filePath
      .replace(`${process.cwd()}/`, '')
      .replace(`${process.cwd()}\\`, '');
    console.log(chalk.underline(relativePath));

    for (const msg of file.messages) {
      const sev = msg.severity === 'error' ? chalk.red('error') : chalk.yellow('warn ');
      const rule = msg.ruleId ? chalk.dim(` ${msg.ruleId}`) : '';
      const positionStr = `${msg.line}:${msg.column}`;
      console.log(`  ${chalk.dim(positionStr)}  ${sev}  ${msg.message}${rule}`);
    }
    console.log();
  }
}

export async function lintCommand(options: {
  fix?: boolean;
  staged?: boolean;
  files?: string[];
  maxWarnings?: number;
}): Promise<void> {
  const config = await loadConfig();

  const result = await withSpinner(
    `Running ESLint + SonarQube analysis${options.fix ? ' (with auto-fix)' : ''}${options.staged ? ' (staged files)' : ''}`,
    async () => runEslint(config, options),
  );

  // Partition results into ESLint vs SonarQube
  const { eslintFiles, sonarFiles, eslintErrors, eslintWarnings, sonarErrors, sonarWarnings } =
    partitionResults(result.files);

  logger.blank();

  if (eslintFiles.length === 0 && sonarFiles.length === 0) {
    logger.success('No lint issues found! ✨');
  } else {
    // Print ESLint issues
    if (eslintFiles.length > 0) {
      printSection('ESLint', '🔍', eslintFiles);
    }

    // Print SonarQube issues
    if (sonarFiles.length > 0) {
      printSection('SonarQube', '📊', sonarFiles);
    }
  }

  // Summary table with separate counts
  logger.table([
    ['ESLint Errors', eslintErrors],
    ['ESLint Warnings', eslintWarnings],
    ['SonarQube Errors', sonarErrors],
    ['SonarQube Warnings', sonarWarnings],
    ['Total Issues', result.errorCount + result.warningCount],
    ['Fixable', result.fixableCount],
    ['Duration', `${(result.duration / 1000).toFixed(2)}s`],
  ]);
  logger.blank();

  if (result.fixableCount > 0 && !options.fix) {
    logger.info(
      `${result.fixableCount} issues are auto-fixable. Run ${chalk.bold('quicklint lint --fix')} to fix them.`,
    );
    logger.blank();
  }

  if (sonarFiles.length > 0) {
    logger.info(
      `Run ${chalk.bold('quicklint report')} to generate a detailed SonarQube HTML report.`,
    );
    logger.blank();
  }

  const hasTooManyWarnings = exceedsMaxWarnings(result.warningCount, options.maxWarnings);
  if (!result.success || hasTooManyWarnings) {
    process.exitCode = 1;
  }
}
