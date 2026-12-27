import assert from 'node:assert/strict';
import * as path from 'node:path';
import { beforeEach, test } from 'node:test';
import { resolveHooks } from '../src/adapters/husky.js';
import { defaultConfig } from '../src/config/defaults.js';
import { clearConfigCache, describeConfigError, loadConfig } from '../src/config/loader.js';
import { validateConfig } from '../src/config/schema.js';
import { deepMerge } from '../src/utils/merge.js';
import { configWith, createProject } from './helpers.js';

const CONFIG = 'quicklint.config.mjs';

beforeEach(() => clearConfigCache());

test('deepMerge merges objects, replaces arrays and does not change its input', () => {
  const base = { a: { x: 1, list: [1, 2] }, b: 1 };
  assert.deepEqual(deepMerge(base, { a: { list: [3] }, b: undefined }), {
    a: { x: 1, list: [3] },
    b: 1,
  });
  assert.deepEqual(base, { a: { x: 1, list: [1, 2] }, b: 1 });
});

test('arrays in the user config replace the defaults', () => {
  const config = configWith({
    commitlint: { extends: ['@my/config'] },
    eslint: { rules: { 'prefer-destructuring': ['error'] } },
    sonarqube: { rules: { 'sonarjs/cognitive-complexity': ['warn', 20] } },
    lintStaged: { config: { '*.{js,jsx,ts,tsx}': ['my-lint'] } },
  });
  assert.deepEqual(config.commitlint.extends, ['@my/config']);
  assert.deepEqual(config.eslint.rules['prefer-destructuring'], ['error']);
  assert.deepEqual(config.eslint.rules['no-var'], 'error');
  assert.deepEqual(config.sonarqube.rules['sonarjs/cognitive-complexity'], ['warn', 20]);
  assert.deepEqual(config.lintStaged.config['*.{js,jsx,ts,tsx}'], ['my-lint']);
});

test('ignorePatterns adds to the defaults', () => {
  const { ignorePatterns } = configWith({ eslint: { ignorePatterns: ['out/'] } }).eslint;
  assert.deepEqual(ignorePatterns, [...defaultConfig.eslint.ignorePatterns, 'out/']);
});

test('the default config is valid', () => {
  assert.deepEqual(validateConfig(defaultConfig), { valid: true, errors: [], warnings: [] });
});

test('invalid options are reported', () => {
  const { valid, errors } = validateConfig({
    eslint: { enabled: 'nope', rules: null },
    prettier: { trailingComma: 'some' },
    commitlint: 5,
    sonarqube: { report: null },
    husky: { hooks: { 'pre-commit': 1 } },
    lintStaged: { config: { '*.js': [1] } },
  });
  assert.equal(valid, false);
  assert.deepEqual(errors.map((error) => error.split(' ')[0]).sort(), [
    'commitlint',
    'eslint.enabled',
    'eslint.rules',
    'husky.hooks',
    'lintStaged.config',
    'prettier.trailingComma',
    'sonarqube.report',
  ]);
});

test('settings without effect are warnings, not errors', () => {
  const { valid, warnings } = validateConfig({ eslnt: {}, eslint: { extends: [] } });
  assert.equal(valid, true);
  assert.equal(warnings.length, 2);
});

test('misspelled options are reported with a suggestion', () => {
  const { warnings } = validateConfig({
    eslint: { rule: {} },
    prettier: { singelQuote: true, somePluginOption: true, useTabs: true },
    sonarqube: { report: { formt: 'json' } },
    huskey: {},
  });
  assert.equal(warnings.length, 4);
  for (const [i, pattern] of [
    /rule".*"rules"/,
    /"singleQuote"/,
    /"report\.format"/,
    /"husky"/,
  ].entries()) {
    assert.match(warnings[i], pattern);
  }
});

test('errors in a config name the file and line', async () => {
  const runtime = createProject({
    [CONFIG]: 'export default {\n  eslint: {},\n  prettier: missing,\n};\n',
  });
  await assert.rejects(loadConfig(runtime), /quicklint\.config\.mjs:3$/);

  // The test runner compiles files itself, so create the error that Node.js throws by hand
  const syntax = createProject({
    [CONFIG]: 'export default {\n  eslint: {}\n  prettier: {},\n};\n',
  });
  const error = Object.assign(new SyntaxError('Unexpected identifier'), {
    filepath: path.join(syntax, CONFIG),
  });
  assert.match(describeConfigError(error), /Unexpected identifier\n.*quicklint\.config\.mjs:3$/);
});

test('a TypeScript config is refused, not ignored', async () => {
  const dir = createProject({ 'quicklint.config.ts': 'export default {};\n' });
  await assert.rejects(loadConfig(dir), /quicklint\.config\.ts is not supported/);
});

test('loadConfig keeps projects apart and never hands out the defaults themselves', async () => {
  const a = createProject({ '.quicklintrc.json': '{ "prettier": { "semi": false } }' });
  const b = createProject({});
  assert.equal((await loadConfig(a)).prettier.semi, false);

  const config = await loadConfig(b);
  assert.equal(config.prettier.semi, true);
  config.prettier.semi = false;
  assert.equal(defaultConfig.prettier.semi, true);
});

test('loadConfig rejects broken and invalid config files', async () => {
  const broken = createProject({ [CONFIG]: 'export default {' });
  const invalid = createProject({ '.quicklintrc.json': '{ "eslint": { "enabled": "yes" } }' });
  await assert.rejects(loadConfig(broken), /Could not load the quicklint config/);
  await assert.rejects(loadConfig(invalid), /eslint\.enabled must be true or false/);
});

test('git hooks follow the enabled flags', () => {
  assert.deepEqual(resolveHooks(defaultConfig), defaultConfig.husky.hooks);
  assert.deepEqual(
    resolveHooks(configWith({ lintStaged: { enabled: false }, commitlint: { enabled: false } })),
    {},
  );
  assert.equal(
    resolveHooks(configWith({ lintStaged: { concurrent: false } }))['pre-commit'],
    'npx lint-staged --concurrent false',
  );
  const custom = { 'pre-commit': 'npm run verify' };
  assert.equal(
    resolveHooks(configWith({ husky: { hooks: custom }, lintStaged: { enabled: false } }))[
      'pre-commit'
    ],
    custom['pre-commit'],
  );
});
