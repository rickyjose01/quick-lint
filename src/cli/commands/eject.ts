/**
 * `eject` command — removes what quicklint added to the project and uninstalls the package.
 *
 * Files, hooks and packages that quicklint did not create are kept.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { removeHusky } from '../../adapters/husky.js';
import { removeLintStaged } from '../../adapters/lint-staged.js';
import { defaultConfig } from '../../config/defaults.js';
import { CONFIG_FILES, loadConfig } from '../../config/loader.js';
import { removeIdeConfigs } from '../../ide/config-emitter.js';
import type { QuickLintConfig } from '../../types/index.js';
import { removeFile } from '../../utils/generated-file.js';
import { logger } from '../../utils/logger.js';
import { runNpm } from '../../utils/npm.js';
import { getPackageInfo, PACKAGE_NAME } from '../../utils/package-info.js';
import { withSpinner } from '../../utils/spinner.js';
import { readState, STATE_FILE } from '../../utils/state.js';
import chalk from 'chalk';

/** A broken config must not prevent removing quicklint. */
async function loadConfigOrDefaults(): Promise<QuickLintConfig> {
  try {
    return await loadConfig();
  } catch (error) {
    logger.warn(error instanceof Error ? error.message : String(error));
    logger.warn('Continuing with the default config');
    return defaultConfig;
  }
}

async function removeQuicklintFiles(cwd: string, dryRun: boolean): Promise<void> {
  for (const name of [...CONFIG_FILES, STATE_FILE]) {
    const exists = await fs.access(path.join(cwd, name)).then(
      () => true,
      () => false,
    );
    if (exists) await removeFile(cwd, name, dryRun);
  }
}

function uninstallPackages(packages: string[], dryRun: boolean): void {
  if (dryRun) {
    logger.info(chalk.bold('Would uninstall:'));
    for (const pkg of packages) logger.info(`  • ${pkg}`);
    return;
  }

  try {
    runNpm(process.cwd(), ['uninstall', ...packages], 'inherit');
  } catch {
    logger.warn('Some packages could not be uninstalled automatically');
    logger.info(`Try manually: npm uninstall ${packages.join(' ')}`);
    process.exitCode = 1;
  }
}

export async function ejectCommand(options: {
  keepDeps?: boolean;
  dryRun?: boolean;
}): Promise<void> {
  const cwd = process.cwd();
  const dryRun = options.dryRun ?? false;

  logger.header(
    dryRun ? 'Eject preview (dry run — no changes will be made)' : 'Ejecting quicklint',
  );
  logger.blank();

  // Read everything that later steps need before deleting it
  const config = await loadConfigOrDefaults();
  const state = await readState(cwd);
  const peers = Object.keys(getPackageInfo().peerDependencies);

  const huskyUnused = await withSpinner('Removing git hooks', async () =>
    removeHusky(config, dryRun),
  );
  await withSpinner('Removing generated config files', async () => {
    await removeLintStaged(config, dryRun);
    await removeIdeConfigs(config, dryRun);
    await removeQuicklintFiles(cwd, dryRun);
  });

  logger.blank();
  const installed = options.keepDeps ? [] : (state?.installedPackages ?? []);
  // Only names from our own list are passed on to npm
  const removable = installed.filter(
    (name) => peers.includes(name) && (huskyUnused || name !== 'husky'),
  );
  uninstallPackages([PACKAGE_NAME, ...removable], dryRun);

  if (!state && !options.keepDeps) {
    logger.info('There is no record of which packages init installed, so they were kept.');
    logger.info(`Remove those you do not need: npm uninstall ${peers.join(' ')}`);
  }

  logger.blank();
  if (dryRun) {
    logger.header('Dry run complete — no changes were made');
    logger.info(`Run ${chalk.bold('npx quicklint eject')} to perform the actual eject.`);
  } else {
    logger.header('quicklint has been ejected! 👋');
    logger.info('Editor settings in .vscode/ were kept.');
  }
  logger.blank();
}
