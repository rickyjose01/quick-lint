/* eslint-disable no-console */
/**
 * Console reporter — colored terminal output with summary
 */
import chalk from 'chalk';
import type { CheckResult, LintResult, PrettierResult } from '../types/index.js';
import { logger } from '../utils/logger.js';

/**
 * Print a full check result to the console
 */
export function printCheckResult(result: CheckResult): void {
  logger.blank();
  logger.header('quicklint Quality Report');
  logger.blank();

  if (result.eslint) {
    printLintResult(result.eslint);
  }

  if (result.sonarqube) {
    printLintResult(result.sonarqube);
  }

  if (result.prettier) {
    printPrettierResult(result.prettier);
  }

  // Summary
  logger.blank();
  console.log(chalk.bold('  Summary'));
  console.log(chalk.dim(`  ${'─'.repeat(50)}`));
  logger.table([
    ['Errors', result.overall.totalErrors],
    ['Warnings', result.overall.totalWarnings],
    ['Duration', `${(result.overall.duration / 1000).toFixed(2)}s`],
    ['Status', result.overall.success ? chalk.green('PASS ✔') : chalk.red('FAIL ✖')],
  ]);
  logger.blank();
}

/**
 * Format a single lint message into a display string
 */
function formatMessage(msg: {
  severity: string;
  line: number;
  column: number;
  message: string;
  ruleId?: string | null;
}): string {
  const sev = msg.severity === 'error' ? chalk.red('error') : chalk.yellow('warn ');
  const rule = msg.ruleId ? chalk.dim(` (${msg.ruleId})`) : '';
  const location = chalk.dim(`${msg.line}:${msg.column}`);
  return `      ${sev}  ${location}  ${msg.message}${rule}`;
}

/**
 * Print issues for a single file
 */
function printFileIssues(file: {
  filePath: string;
  messages: {
    severity: string;
    line: number;
    column: number;
    message: string;
    ruleId?: string | null;
  }[];
}): void {
  const relativePath = file.filePath
    .replace(`${process.cwd()}/`, '')
    .replace(`${process.cwd()}\\`, '');
  console.log(chalk.dim(`    ${relativePath}`));

  const msgsToShow = file.messages.slice(0, 5);
  for (const msg of msgsToShow) {
    console.log(formatMessage(msg));
  }

  if (file.messages.length > 5) {
    console.log(chalk.dim(`      ... and ${file.messages.length - 5} more`));
  }
}

/**
 * Print lint result for a single tool
 */
function printLintResult(result: LintResult): void {
  const icon = result.success ? chalk.green('✔') : chalk.red('✖');
  const toolName = result.tool.charAt(0).toUpperCase() + result.tool.slice(1);

  console.log(
    `  ${icon} ${chalk.bold(toolName)} — ${result.errorCount} errors, ${result.warningCount} warnings (${(result.duration / 1000).toFixed(2)}s)`,
  );

  if (result.files.length === 0) {
    logger.blank();
    return;
  }

  const filesToShow = result.files.slice(0, 10);
  for (const file of filesToShow) {
    printFileIssues(file);
  }

  if (result.files.length > 10) {
    console.log(chalk.dim(`    ... and ${result.files.length - 10} more files`));
  }

  logger.blank();
}

/**
 * Print Prettier check result
 */
function printPrettierResult(result: PrettierResult): void {
  const icon = result.success ? chalk.green('✔') : chalk.yellow('⚠');

  console.log(
    `  ${icon} ${chalk.bold('Prettier')} — ${result.unformattedFiles.length} unformatted files out of ${result.totalFiles} (${(result.duration / 1000).toFixed(2)}s)`,
  );

  for (const { filePath, error } of result.failedFiles) {
    console.log(`    ${chalk.red('error')}  ${filePath}: ${error}`);
  }

  if (result.unformattedFiles.length > 0) {
    const filesToShow = result.unformattedFiles.slice(0, 10);
    for (const file of filesToShow) {
      console.log(chalk.dim(`    ${file}`));
    }
    if (result.unformattedFiles.length > 10) {
      console.log(chalk.dim(`    ... and ${result.unformattedFiles.length - 10} more`));
    }
    console.log(chalk.dim(`    Run ${chalk.bold('quicklint format')} to fix formatting.`));
  }

  logger.blank();
}
