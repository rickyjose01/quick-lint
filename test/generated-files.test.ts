import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFormatting } from '../src/adapters/prettier.js';
import { removeLintStaged, setupLintStaged } from '../src/adapters/lint-staged.js';
import { defaultConfig } from '../src/config/defaults.js';
import { emitIdeConfigs, removeIdeConfigs } from '../src/ide/config-emitter.js';
import { configWith, enterProject, exists, read, writeFiles } from './helpers.js';

const SETTINGS = `{
    // My favourite size
    "editor.tabSize": 4,
    "editor.defaultFormatter": "biomejs.biome",
    "prettier.semi": false, /* trailing comma next */
}
`;

test('VS Code settings keep comments, formatting and user values', async () => {
  const dir = enterProject({ '.vscode/settings.json': SETTINGS });
  await emitIdeConfigs(defaultConfig);

  const settings = read(dir, '.vscode/settings.json');
  assert.match(settings, /\/\/ My favourite size/);
  assert.match(settings, /\/\* trailing comma next \*\//);
  assert.match(settings, /"editor.defaultFormatter": "biomejs.biome"/);
  assert.match(settings, /"prettier.semi": false/);
  assert.match(settings, /^ {4}"eslint.useFlatConfig": true/m);

  await emitIdeConfigs(defaultConfig);
  assert.equal(read(dir, '.vscode/settings.json'), settings);
});

test('a broken VS Code file is left alone', async () => {
  const broken = '{ "editor.tabSize": 4, oops';
  const dir = enterProject({ '.vscode/settings.json': broken, '.vscode/extensions.json': broken });
  await emitIdeConfigs(defaultConfig);
  assert.equal(read(dir, '.vscode/settings.json'), broken);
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
    '.prettierrc.json': '{ "semi": false }\n',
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
  assert.equal(JSON.parse(read(dir, '.prettierrc.json')).semi, false);

  // Reformatting a generated file does not make it the user's
  writeFiles(dir, { '.prettierrc.json': JSON.stringify(JSON.parse(read(dir, '.prettierrc.json'))) });
  await removeIdeConfigs(defaultConfig);
  await removeLintStaged(defaultConfig);
  for (const name of ['eslint.config.mjs', '.prettierrc.json', '.lintstagedrc.json']) {
    assert.equal(exists(dir, name), false, name);
  }
});

test('generated files pass the format check', async () => {
  enterProject({});
  await emitIdeConfigs(defaultConfig);
  await setupLintStaged(defaultConfig);
  assert.deepEqual((await checkFormatting(defaultConfig)).unformattedFiles, []);
});
