import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  detectPackageManager,
  formatCommand,
  runPackageManager,
} from '../src/utils/package-manager.js';
import { createProject, git } from './helpers.js';

const YARN_LOCK = 'yarn.lock';
const PACKAGE_JSON = 'package.json';
const PNPM_LOCK = 'pnpm-lock.yaml';
const YARN_ADD = 'yarn add -D';
const PNPM_ADD = 'pnpm add -D';

async function detect(files: Record<string, string>, folder = ''): Promise<string> {
  const dir = createProject(files);
  git(dir, 'init', '-q');
  const manager = await detectPackageManager(folder ? `${dir}/${folder}` : dir);
  return [manager.name, ...manager.add].join(' ');
}

test('the package manager of the project is used', async () => {
  assert.equal(await detect({}), 'npm install --save-dev');
  assert.equal(await detect({ [PNPM_LOCK]: '' }), PNPM_ADD);
  assert.equal(await detect({ [YARN_LOCK]: '' }), YARN_ADD);
  assert.equal(await detect({ 'bun.lock': '' }), 'bun add -d');
  // A stray package-lock.json does not make it an npm project
  assert.equal(await detect({ [YARN_LOCK]: '', 'package-lock.json': '{}' }), YARN_ADD);
  // The declaration in package.json is the most reliable source
  const declared = '{ "packageManager": "pnpm@9.15.0" }';
  assert.equal(await detect({ [PACKAGE_JSON]: declared, [YARN_LOCK]: '' }), PNPM_ADD);
});

test('packages are added to the workspace root on purpose', async () => {
  const workspaces = '{ "workspaces": ["packages/*"] }';
  assert.equal(
    await detect({ [PNPM_LOCK]: '', 'pnpm-workspace.yaml': 'packages: ["packages/*"]' }),
    'pnpm add -D -w',
  );
  assert.equal(await detect({ [YARN_LOCK]: '', [PACKAGE_JSON]: workspaces }), 'yarn add -D -W');
  const modern = '# generated\n\n__metadata:\n  version: 8\n';
  assert.equal(await detect({ [YARN_LOCK]: modern, [PACKAGE_JSON]: workspaces }), YARN_ADD);
});

test('the lockfile of a repository also counts in its subfolders', async () => {
  const files = { [PNPM_LOCK]: '', 'packages/ui/package.json': '{}' };
  assert.equal(await detect(files, 'packages/ui'), PNPM_ADD);
});

test('commands can be copied, and arguments cannot run other commands', async () => {
  const dir = createProject({ [YARN_LOCK]: '' });
  const manager = await detectPackageManager(dir);
  assert.equal(formatCommand(manager, ['add', 'husky@^9.1.7']), 'yarn add "husky@^9.1.7"');
  assert.throws(() => runPackageManager(dir, manager, ['add', 'x" & calc'], 'pipe'), /Refusing/);
});
