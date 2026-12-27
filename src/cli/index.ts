/**
 * quicklint CLI — main entry point
 */
import { Command, InvalidArgumentError, Option } from 'commander';
import chalk from 'chalk';
import { initCommand } from './commands/init.js';
import { lintCommand } from './commands/lint.js';
import { formatCommand } from './commands/format.js';
import { checkCommand } from './commands/check.js';
import { reportCommand } from './commands/report.js';
import { ejectCommand } from './commands/eject.js';
import { commitlintCommand } from './commands/commitlint.js';
import { logger } from '../utils/logger.js';
import { getPackageInfo } from '../utils/package-info.js';

function parseCount(value: string): number {
  if (!/^\d+$/.test(value)) throw new InvalidArgumentError('It must be 0 or a positive number.');
  return Number(value);
}

const createMaxWarningsOption = (): Option =>
  new Option('--max-warnings <count>', 'Fail when there are more warnings than this').argParser(
    parseCount,
  );

const program = new Command();

program
  .name('quicklint')
  .description(
    `${chalk.hex('#7c3aed')('⚡ Quicklint')} — Unified code quality orchestrator for React`,
  )
  .version(getPackageInfo().version);

program
  .command('init')
  .description('Initialize quicklint in your project')
  .action(async () => initCommand());

program
  .command('lint')
  .description('Run ESLint + SonarJS analysis')
  .option('--fix', 'Automatically fix problems')
  .option('--staged', 'Only lint staged files')
  .addOption(createMaxWarningsOption())
  .argument('[files...]', 'Specific files to lint')
  .action(
    async (files: string[], options: { fix?: boolean; staged?: boolean; maxWarnings?: number }) =>
      lintCommand({ ...options, files }),
  );

program
  .command('format')
  .description('Format code with Prettier')
  .option('--check', 'Check formatting without writing')
  .option('--staged', 'Only format staged files')
  .argument('[files...]', 'Specific files to format')
  .action(async (files: string[], options: { check?: boolean; staged?: boolean }) =>
    formatCommand({ ...options, files }),
  );

program
  .command('check')
  .description('Run all quality checks (lint + format check + SonarQube)')
  .addOption(createMaxWarningsOption())
  .action(async (options: { maxWarnings?: number }) => checkCommand(options));

program
  .command('report')
  .description('Generate SonarQube-style analysis report')
  // No defaults here: they would hide the values from the config file
  .addOption(
    new Option('-f, --format <format>', 'Report format (default: from config, or html)').choices([
      'html',
      'json',
      'both',
    ]),
  )
  .option('-o, --output <dir>', 'Output directory (default: from config, or ./reports)')
  .action(async (options: { format?: string; output?: string }) => reportCommand(options));

program
  .command('commitlint')
  .description('Lint commit message (used by git hooks)')
  .requiredOption('--edit <file>', 'Path to the commit message file')
  .action(async (options: { edit: string }) => commitlintCommand(options.edit));

program
  .command('eject')
  .description('Remove everything quicklint added and uninstall the package')
  .option('--dry-run', 'Preview changes without making them')
  .option('--keep-deps', 'Keep peer dependencies installed')
  .action(async (options: { dryRun?: boolean; keepDeps?: boolean }) => ejectCommand(options));

try {
  await program.parseAsync();
} catch (error) {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
