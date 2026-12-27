/**
 * `init` command — scaffolds quicklint in a project
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { findConfigFile, loadConfig } from '../../config/loader.js';
import { adoptLegacyHooks, setupHusky } from '../../adapters/husky.js';
import { adoptLegacyLintStaged, setupLintStaged } from '../../adapters/lint-staged.js';
import { emitIdeConfigs } from '../../ide/config-emitter.js';
import { parseJsonObject, readTextIfExists } from '../../utils/json-file.js';
import { logger } from '../../utils/logger.js';
import {
  getPackageInfo,
  PACKAGE_NAME,
  PACKAGE_ROOT,
  type PackageInfo,
} from '../../utils/package-info.js';
import {
  detectPackageManager,
  formatCommand,
  runPackageManager,
} from '../../utils/package-manager.js';
import { withSpinner } from '../../utils/spinner.js';
import { formatState, readState, updateState } from '../../utils/state.js';
import chalk from 'chalk';

interface HostPackage {
  type?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

async function readHostPackage(cwd: string): Promise<HostPackage> {
  const text = await readTextIfExists(path.join(cwd, 'package.json'));
  const pkg = text === null ? null : parseJsonObject(text);
  if (!pkg) throw new Error('No valid package.json found here. Run "npm init" first');
  return pkg;
}

/**
 * Peer dependencies that the host project does not list, as `name@range` specs.
 *
 * The range is the one quicklint is tested with. The latest version may not work together with
 * the other tools, or may need a newer Node.js.
 */
export function getMissingPeers(
  host: HostPackage,
  { peerDependencies, devDependencies }: Omit<PackageInfo, 'version'>,
): Array<{ name: string; spec: string }> {
  const installed = { ...host.dependencies, ...host.devDependencies, ...host.peerDependencies };
  return Object.entries(peerDependencies)
    .filter(([name]) => !installed[name])
    .map(([name, range]) => ({ name, spec: `${name}@${devDependencies[name] ?? range}` }));
}

async function installPackages(cwd: string, specs: string[]): Promise<boolean> {
  const manager = await detectPackageManager(cwd);
  const args = [...manager.add, ...specs];
  try {
    runPackageManager(cwd, manager, args, 'pipe');
    return true;
  } catch (error) {
    // pnpm writes its errors to stdout
    const { stdout, stderr } = error as { stdout?: Buffer; stderr?: Buffer };
    const output = [stdout, stderr].map((text) => text?.toString().trim()).filter(Boolean);
    if (output.length > 0) logger.error(output.join('\n'));
    logger.warn('Some packages could not be installed automatically');
    logger.info(`Try manually: ${formatCommand(manager, args)}`);
    return false;
  }
}

/**
 * Install the peer dependencies that are missing from the host project's package.json.
 *
 * @returns whether everything is installed
 */
async function installMissingPeers(cwd: string): Promise<boolean> {
  const missing = getMissingPeers(await readHostPackage(cwd), getPackageInfo());
  if (missing.length === 0) {
    logger.success('All required packages are already in package.json');
    return true;
  }

  const names = missing.map(({ name }) => name);
  logger.info(`Installing ${missing.length} missing package(s): ${names.join(', ')}`);
  const specs = missing.map(({ spec }) => spec);
  if (!(await installPackages(cwd, specs))) return false;

  // Remembered so that `eject` only uninstalls what `init` installed
  await updateState(cwd, (state) => {
    state.installedPackages = [...new Set([...state.installedPackages, ...names])];
  });
  logger.success(`Installed ${missing.length} package(s)`);
  return true;
}

/**
 * Ensure quicklint itself is installed in the project's node_modules.
 * This is required for the eslint.config.mjs proxy to resolve imports.
 *
 * @returns whether it is installed
 */
async function ensureQuickLintInstalled(cwd: string): Promise<boolean> {
  try {
    await fs.access(path.join(cwd, 'node_modules', PACKAGE_NAME));
    return true;
  } catch {
    // Not installed yet
  }
  logger.info('Installing quicklint as a dev dependency...');
  if (!(await installPackages(cwd, [`${PACKAGE_NAME}@^${getPackageInfo().version}`]))) return false;
  logger.success('Installed quicklint');
  return true;
}

async function createConfigFile(cwd: string, host: HostPackage): Promise<void> {
  // The template is an ES module, which older Node.js versions only accept from a .js file
  // when the package is an ES module too
  const name = host.type === 'module' ? 'quicklint.config.js' : 'quicklint.config.mjs';
  await withSpinner(`Creating ${name}`, async () => {
    await fs.copyFile(
      path.join(PACKAGE_ROOT, 'templates', 'quicklint.config.js'),
      path.join(cwd, name),
    );
  });
}

export async function initCommand(): Promise<void> {
  logger.header('Initializing quicklint');
  logger.blank();

  const cwd = process.cwd();
  const host = await readHostPackage(cwd);

  // 1. Create the config file if there is none
  const existingConfig = await findConfigFile(cwd);
  if (existingConfig) {
    logger.info(`${existingConfig} already exists — keeping it`);
  } else {
    await createConfigFile(cwd, host);
  }

  // 2. Load the config (defaults + user overrides) before changing anything else
  const config = await loadConfig(cwd);

  // 3. A config without a state file means the project was set up by quicklint 1.x
  if (existingConfig && !(await readState(cwd))) {
    await adoptLegacyHooks(cwd, config);
    await adoptLegacyLintStaged(cwd, config);
  }

  // 4. Ensure quicklint itself is installed (required for IDE proxy)
  const isInstalled = await withSpinner(
    'Ensuring quicklint is installed',
    async () => ensureQuickLintInstalled(cwd),
    Boolean,
  );

  // 5. Install missing peer dependencies
  const hasPeers = await withSpinner(
    'Checking and installing dependencies',
    async () => installMissingPeers(cwd),
    Boolean,
  );

  // 6. Set up Husky hooks and lint-staged
  await withSpinner('Setting up git hooks and lint tools', async () => {
    await setupHusky(config);
    await setupLintStaged(config);
  });

  // 7. Generate IDE config files
  await withSpinner('Configuring IDE integration', async () => emitIdeConfigs(config));
  await formatState(cwd, config);

  if (isInstalled && hasPeers) {
    printNextSteps(existingConfig ?? 'your quicklint config file');
    return;
  }
  logger.blank();
  logger.error('The setup is not complete, because packages could not be installed (see above).');
  logger.info(`Install them, then run ${chalk.bold('npx quicklint init')} again.`);
  process.exitCode = 1;
}

function printNextSteps(configFile: string): void {
  logger.blank();
  logger.header('quicklint is ready! 🚀');
  logger.blank();

  logger.info('Available commands:');
  logger.table([
    ['quicklint lint', 'Run ESLint + SonarJS analysis'],
    ['quicklint format', 'Format code with Prettier'],
    ['quicklint check', 'Run all quality checks'],
    ['quicklint report', 'Generate SonarQube-style report'],
  ]);
  logger.blank();

  logger.info(chalk.bold('IDE Integration:'));
  logger.info('  • Install the recommended VS Code extensions when prompted');
  logger.info('  • Reload your IDE window so that ESLint picks up the new packages');
  logger.blank();
  logger.info(`Customize quicklint by editing ${configFile}.`);
  logger.info('After changing Prettier, Husky, lint-staged or IDE settings, re-run init.');
  logger.info('Commit .quicklint-state.json: eject uses it to remove only what init added.');
  logger.blank();
}
