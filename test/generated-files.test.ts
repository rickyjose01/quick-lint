import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFormatting } from '../src/adapters/prettier.js';
import { removeLintStaged, setupLintStaged } from '../src/adapters/lint-staged.js';
import { defaultConfig } from '../src/config/defaults.js';
import { emitIdeConfigs, removeIdeConfigs } from '../src/ide/config-emitter.js';
import { configWith, enterProject, exists, read, writeFiles } from './helpers.js';

const SETTINGS_FILE = '.vscode/settings.json';
const PRETTIERRC = '.prettierrc.json';
const SETTINGS = `{
    // My favourite size
    "editor.tabSize": 4,
    "editor.defaultFormatter": "biomejs.biome",
    "prettier.semi": false, /* trailing comma next */
}
`;

test('VS Code settings keep comments, formatting and user values', async () => {
  const dir = enterProject({ [SETTINGS_FILE]: SETTINGS });
  await emitIdeConfigs(defaultConfig);

  const settings = read(dir, SETTINGS_FILE);
  assert.match(settings, /\/\/ My favourite size/);
  assert.match(settings, /\/\* trailing comma next \*\//);
  assert.match(settings, /"editor.defaultFormatter": "biomejs.biome"/);
  assert.match(settings, /"prettier.semi": false/);
  assert.match(settings, /^ {4}"eslint.useFlatConfig": true/m);

  await emitIdeConfigs(defaultConfig);
  assert.equal(read(dir, SETTINGS_FILE), settings);
});

test('a broken VS Code file is left alone', async () => {
  const broken = '{ "editor.tabSize": 4, oops';
  const dir = enterProject({ [SETTINGS_FILE]: broken, '.vscode/extensions.json': broken });
  await emitIdeConfigs(defaultConfig);
  assert.equal(read(dir, SETTINGS_FILE), broken);
  assert.equal(read(dir, '.vscode/extensions.json'), broken);
});

test('extension recommendations are appended', async () => {
  const dir = enterProject({
    '.vscode/extensions.json': '{\n  // team picks\n  "recommendations": ["a.b"]\n}\n',
  });
  await emitIdeConfigs(defaultConfig);
  const text = read(dir, '.vscode/extensions.json');
  assert.match(text, /team picks/);
  for (const id of ['a.b', 'dbaeumer.vscode-eslint', 'esbenp.prettier-vscode']) {
    assert.ok(text.includes(`"${id}"`), id);
  }
});

test('config files the user wrote are neither overwritten nor removed', async () => {
  const files = {
    'eslint.config.mjs': 'export default [];\n',
    [PRETTIERRC]: '{ "semi": false }\n',
    '.lintstagedrc.json': '{ "*.ts": "my-lint" }\n',
  };
  const dir = enterProject(files);
  await emitIdeConfigs(defaultConfig);
  await setupLintStaged(defaultConfig);
  await removeIdeConfigs(defaultConfig);
  await removeLintStaged(defaultConfig);
  for (const [name, content] of Object.entries(files)) assert.equal(read(dir, name), content);
});

test('no proxy is generated next to another ESLint config', async () => {
  const dir = enterProject({ 'eslint.config.js': 'module.exports = [];\n' });
  await emitIdeConfigs(defaultConfig);
  assert.equal(exists(dir, 'eslint.config.mjs'), false);
});

test('generated files follow config changes and are removed again', async () => {
  const dir = enterProject({});
  await emitIdeConfigs(defaultConfig);
  await setupLintStaged(defaultConfig);

  const changed = configWith({ prettier: { semi: false } });
  await emitIdeConfigs(changed);
  assert.equal(JSON.parse(read(dir, PRETTIERRC)).semi, false);

  // Reformatting a generated file does not make it the user's
  writeFiles(dir, { [PRETTIERRC]: JSON.stringify(JSON.parse(read(dir, PRETTIERRC))) });
  await removeIdeConfigs(defaultConfig);
  await removeLintStaged(defaultConfig);
  for (const name of ['eslint.config.mjs', PRETTIERRC, '.lintstagedrc.json']) {
    assert.equal(exists(dir, name), false, name);
  }
});

test('the reports are added to an existing .gitignore section', async () => {
  const section = 'node_modules\n\n# quicklint generated\n# eslint.config.mjs\n';
  const dir = enterProject({ '.gitignore': section });
  const config = configWith({ sonarqube: { report: { outputDir: './docs/quality' } } });
  await emitIdeConfigs(config);
  await emitIdeConfigs(config);
  assert.equal(
    read(dir, '.gitignore'),
    section.replace('generated\n', 'generated\n/docs/quality/sonarqube-report.*\n'),
  );
});

test('generated files pass the format check', async () => {
  enterProject({});
  await emitIdeConfigs(defaultConfig);
  await setupLintStaged(defaultConfig);
  assert.deepEqual((await checkFormatting(defaultConfig)).unformattedFiles, []);
});
