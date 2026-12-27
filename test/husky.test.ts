import assert from 'node:assert/strict';
import * as path from 'node:path';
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

const PACKAGE =
  '{\n  "name": "host",\n  "scripts": {\n    "build": "vite build"\n  },\n  "devDependencies": {\n    "husky": "^9.0.0"\n  }\n}\n';
const PACKAGE_JSON = 'package.json';
const PRE_COMMIT = '.husky/pre-commit';
const COMMIT_MSG_FILE = '.husky/commit-msg';
const LINT_STAGED = 'lint-staged';
const NPX_LINT_STAGED = 'npx lint-staged';
const COMMIT_MSG = defaultConfig.husky.hooks['commit-msg'];
const GENERATED_HOOK = '#!/usr/bin/env sh\nlint-staged\n';
let dir: string;

beforeEach(() => {
  dir = enterProject({ [PACKAGE_JSON]: PACKAGE });
  git(dir, 'init', '-q');
});

test('hook commands are matched by line, not by substring', () => {
  const content = '#!/usr/bin/env sh\n# lint-staged is slow\nlint-staged --quiet\n';
  assert.equal(addHookCommand(content, LINT_STAGED), `${content}lint-staged\n`);
  assert.equal(removeHookCommand(content, LINT_STAGED), content);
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
  assert.equal(read(dir, PRE_COMMIT), GENERATED_HOOK);
  assert.equal(JSON.parse(read(dir, PACKAGE_JSON)).scripts.prepare, 'husky');
});

test('no prepare script is added when husky is not installed', async () => {
  const pkg = '{\n  "name": "host"\n}\n';
  writeFiles(dir, { [PACKAGE_JSON]: pkg });
  await setupHusky(defaultConfig);
  assert.equal(read(dir, PACKAGE_JSON), pkg);
});

test('existing hooks survive repeated setup and removal', async () => {
  const preCommit = '#!/usr/bin/env sh\nnpm run my-check\n';
  writeFiles(dir, { [PRE_COMMIT]: preCommit, '.husky/pre-push': 'npm run e2e\n' });

  await setupHusky(defaultConfig);
  await setupHusky(defaultConfig);
  assert.equal(read(dir, PRE_COMMIT), `${preCommit}lint-staged\n`);

  assert.equal(await removeHusky(defaultConfig), false);
  assert.equal(read(dir, PRE_COMMIT), preCommit);
  assert.equal(read(dir, '.husky/pre-push'), 'npm run e2e\n');
  assert.equal(exists(dir, COMMIT_MSG_FILE), false);
});

test('a command the user already had is not removed', async () => {
  writeFiles(dir, { [PRE_COMMIT]: `${LINT_STAGED}\n` });
  await setupHusky(defaultConfig);
  await removeHusky(defaultConfig);
  assert.equal(read(dir, PRE_COMMIT), `${LINT_STAGED}\n`);
});

test('changing a hook command replaces the previous one', async () => {
  await setupHusky(defaultConfig);
  await setupHusky(configWith({ husky: { hooks: { 'pre-commit': 'npm run verify' } } }));
  assert.equal(read(dir, PRE_COMMIT), '#!/usr/bin/env sh\nnpm run verify\n');
});

test('removal undoes the setup when no other hooks are left', async () => {
  await setupHusky(defaultConfig);
  git(dir, 'config', 'core.hooksPath', '.husky/_');

  assert.equal(await removeHusky(defaultConfig), true);
  assert.equal(exists(dir, '.husky'), false);
  assert.equal(JSON.parse(read(dir, PACKAGE_JSON)).scripts.prepare, undefined);
  assert.throws(() => git(dir, 'config', 'core.hooksPath'));
});

test('an existing prepare script is never changed', async () => {
  const pkg = PACKAGE.replace('"build": "vite build"', '"prepare": "husky && npm run codegen"');
  writeFiles(dir, { [PACKAGE_JSON]: pkg });
  await setupHusky(defaultConfig);
  await removeHusky(defaultConfig);
  assert.equal(read(dir, PACKAGE_JSON), pkg);
});

test('dry run changes nothing', async () => {
  await setupHusky(defaultConfig);
  const before = [read(dir, PRE_COMMIT), read(dir, PACKAGE_JSON)];
  assert.equal(await removeHusky(defaultConfig, true), true);
  assert.deepEqual([read(dir, PRE_COMMIT), read(dir, PACKAGE_JSON)], before);
});

test('hooks from quicklint 1.x are recognised without a state file', async () => {
  writeFiles(dir, {
    [PRE_COMMIT]: 'npm test\nnpx lint-staged\n',
    [COMMIT_MSG_FILE]: `#!/usr/bin/env sh\nnpx ${COMMIT_MSG}\n`,
  });
  assert.equal(await removeHusky(defaultConfig), false);
  assert.equal(read(dir, PRE_COMMIT), 'npm test\n');
  assert.equal(exists(dir, COMMIT_MSG_FILE), false);
});

test('upgrading from 1.x takes over its hooks', async () => {
  writeFiles(dir, { [PRE_COMMIT]: `${NPX_LINT_STAGED}\n` });
  await adoptLegacyHooks(dir, defaultConfig);
  await setupHusky(defaultConfig);
  assert.equal(read(dir, PRE_COMMIT), GENERATED_HOOK);
  await removeHusky(defaultConfig);
  assert.equal(exists(dir, '.husky'), false);
});

test('disabling husky in a new project keeps hooks quicklint did not add', async () => {
  writeFiles(dir, { [PRE_COMMIT]: `${LINT_STAGED}\n` });
  await updateState(dir, () => {});
  await setupHusky(configWith({ husky: { enabled: false } }));
  assert.equal(read(dir, PRE_COMMIT), `${LINT_STAGED}\n`);
});

test('the older default commands in a config are updated', async () => {
  const hooks = { 'pre-commit': NPX_LINT_STAGED, 'commit-msg': `npx ${COMMIT_MSG}` };
  await setupHusky(configWith({ husky: { hooks } }));
  assert.equal(read(dir, PRE_COMMIT), GENERATED_HOOK);
  assert.equal(read(dir, COMMIT_MSG_FILE), `#!/usr/bin/env sh\n${COMMIT_MSG}\n`);
});

test('lint-staged does not run twice when the user already runs it through npx', async () => {
  writeFiles(dir, { [PRE_COMMIT]: `${NPX_LINT_STAGED}\n` });
  await setupHusky(defaultConfig);
  await setupHusky(defaultConfig);
  assert.equal(read(dir, PRE_COMMIT), `${NPX_LINT_STAGED}\n`);
  await removeHusky(defaultConfig);
  assert.equal(read(dir, PRE_COMMIT), `${NPX_LINT_STAGED}\n`);
});

test('hooks of a project in a subfolder run there', async () => {
  const web = path.join(dir, 'apps/my web');
  writeFiles(web, { [PACKAGE_JSON]: PACKAGE, 'node_modules/.bin/lint-staged': '' });
  process.chdir(web);
  await setupHusky(defaultConfig);
  await setupHusky(defaultConfig);
  assert.equal(read(web, PRE_COMMIT), "#!/usr/bin/env sh\ncd 'apps/my web'\nlint-staged\n");
  // "husky" alone does nothing in a subfolder
  assert.equal(read(web, PACKAGE_JSON), PACKAGE);

  const prepare = String.raw`cd ../.. && husky \"apps/my web/.husky\"`;
  const suggested = PACKAGE.replace('"build": "vite build"', `"prepare": "${prepare}"`);
  writeFiles(web, { [PACKAGE_JSON]: suggested });
  assert.equal(await removeHusky(defaultConfig), true);
  assert.equal(exists(web, '.husky'), false);
  assert.equal(JSON.parse(read(web, PACKAGE_JSON)).scripts.prepare, undefined);
});

test('a hook that changes the folder itself is respected', async () => {
  const web = path.join(dir, 'web');
  writeFiles(web, { [PACKAGE_JSON]: PACKAGE, [PRE_COMMIT]: 'cd web\n', 'node_modules/.bin/x': '' });
  process.chdir(web);
  await setupHusky(defaultConfig);
  assert.equal(read(web, PRE_COMMIT), 'cd web\nlint-staged\n');
});
