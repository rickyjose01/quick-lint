import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  addHookCommand,
  adoptLegacyHooks,
  removeHookCommand,
  removeHusky,
  setupHusky,
} from '../src/adapters/husky.js';
import { defaultConfig } from '../src/config/defaults.js';
import { updateState } from '../src/utils/state.js';
import { configWith, enterProject, exists, git, read, writeFiles } from './helpers.js';

const PACKAGE = '{\n  "name": "host",\n  "scripts": {\n    "build": "vite build"\n  }\n}\n';
const COMMIT_MSG = defaultConfig.husky.hooks['commit-msg'];
let dir: string;

beforeEach(() => {
  dir = enterProject({ 'package.json': PACKAGE });
  git(dir, 'init', '-q');
});

test('hook commands are matched by line, not by substring', () => {
  const content = '#!/usr/bin/env sh\n# npx lint-staged is slow\nnpx lint-staged --quiet\n';
  assert.equal(addHookCommand(content, 'npx lint-staged'), `${content}npx lint-staged\n`);
  assert.equal(removeHookCommand(content, 'npx lint-staged'), content);
});

test('multi-line commands are added once and removed completely', () => {
  const command = 'npm run a\nnpm run b';
  const once = addHookCommand('npm test\n', command);
  assert.equal(once, 'npm test\nnpm run a\nnpm run b\n');
  assert.equal(addHookCommand(once, command), once);
  assert.equal(removeHookCommand(once, command), 'npm test\n');
});

test('a new project gets hooks without "npm test"', async () => {
  await setupHusky(defaultConfig);
  assert.equal(read(dir, '.husky/pre-commit'), '#!/usr/bin/env sh\nnpx lint-staged\n');
  assert.equal(JSON.parse(read(dir, 'package.json')).scripts.prepare, 'husky');
});

test('existing hooks survive repeated setup and removal', async () => {
  const preCommit = '#!/usr/bin/env sh\nnpm run my-check\n';
  writeFiles(dir, { '.husky/pre-commit': preCommit, '.husky/pre-push': 'npm run e2e\n' });

  await setupHusky(defaultConfig);
  await setupHusky(defaultConfig);
  assert.equal(read(dir, '.husky/pre-commit'), `${preCommit}npx lint-staged\n`);

  assert.equal(await removeHusky(defaultConfig), false);
  assert.equal(read(dir, '.husky/pre-commit'), preCommit);
  assert.equal(read(dir, '.husky/pre-push'), 'npm run e2e\n');
  assert.equal(exists(dir, '.husky/commit-msg'), false);
});

test('a command the user already had is not removed', async () => {
  writeFiles(dir, { '.husky/pre-commit': 'npx lint-staged\n' });
  await setupHusky(defaultConfig);
  await removeHusky(defaultConfig);
  assert.equal(read(dir, '.husky/pre-commit'), 'npx lint-staged\n');
});

test('changing a hook command replaces the previous one', async () => {
  await setupHusky(defaultConfig);
  await setupHusky(configWith({ husky: { hooks: { 'pre-commit': 'npm run verify' } } }));
  assert.equal(read(dir, '.husky/pre-commit'), '#!/usr/bin/env sh\nnpm run verify\n');
});

test('removal undoes the setup when no other hooks are left', async () => {
  await setupHusky(defaultConfig);
  git(dir, 'config', 'core.hooksPath', '.husky/_');

  assert.equal(await removeHusky(defaultConfig), true);
  assert.equal(exists(dir, '.husky'), false);
  assert.equal(JSON.parse(read(dir, 'package.json')).scripts.prepare, undefined);
  assert.throws(() => git(dir, 'config', 'core.hooksPath'));
});

test('an existing prepare script is never changed', async () => {
  const pkg = PACKAGE.replace('"build": "vite build"', '"prepare": "husky && npm run codegen"');
  writeFiles(dir, { 'package.json': pkg });
  await setupHusky(defaultConfig);
  await removeHusky(defaultConfig);
  assert.equal(read(dir, 'package.json'), pkg);
});

test('dry run changes nothing', async () => {
  await setupHusky(defaultConfig);
  const before = [read(dir, '.husky/pre-commit'), read(dir, 'package.json')];
  assert.equal(await removeHusky(defaultConfig, true), true);
  assert.deepEqual([read(dir, '.husky/pre-commit'), read(dir, 'package.json')], before);
});

test('hooks from quicklint 1.x are recognised without a state file', async () => {
  writeFiles(dir, {
    '.husky/pre-commit': 'npm test\nnpx lint-staged\n',
    '.husky/commit-msg': `#!/usr/bin/env sh\n${COMMIT_MSG}\n`,
  });
  assert.equal(await removeHusky(defaultConfig), false);
  assert.equal(read(dir, '.husky/pre-commit'), 'npm test\n');
  assert.equal(exists(dir, '.husky/commit-msg'), false);
});

test('upgrading from 1.x takes over its hooks', async () => {
  writeFiles(dir, { '.husky/pre-commit': 'npx lint-staged\n' });
  await adoptLegacyHooks(dir, defaultConfig);
  await removeHusky(defaultConfig);
  assert.equal(exists(dir, '.husky'), false);
});

test('disabling husky in a new project keeps hooks quicklint did not add', async () => {
  writeFiles(dir, { '.husky/pre-commit': 'npx lint-staged\n' });
  await updateState(dir, () => {});
  await setupHusky(configWith({ husky: { enabled: false } }));
  assert.equal(read(dir, '.husky/pre-commit'), 'npx lint-staged\n');
});
