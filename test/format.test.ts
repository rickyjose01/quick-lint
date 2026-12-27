import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFormatting, formatFiles } from '../src/adapters/prettier.js';
import { defaultConfig } from '../src/config/defaults.js';
import { enterProject, git, read } from './helpers.js';

const NESTED = 'src/a.js';
const UGLY = 'const a = "x"\n';
const FORMATTED = "const a = 'x';\n";

test('ignore files and generated output are respected', async () => {
  enterProject({
    '.prettierignore': 'legacy/\n',
    '.gitignore': 'generated.js\n',
    'legacy/a.js': UGLY,
    'generated.js': UGLY,
    'reports/sonarqube-report.html': '<p   >x</p>',
    'dist/b.js': UGLY,
    'src/c.js': UGLY,
  });
  const { unformattedFiles } = await checkFormatting(defaultConfig);
  assert.deepEqual(
    unformattedFiles.map((file) => file.replaceAll('\\', '/')),
    ['src/c.js'],
  );
});

test('files that cannot be parsed make the check fail', async () => {
  enterProject({ 'broken.js': 'const = ;\n' });
  for (const run of [checkFormatting, formatFiles]) {
    const result = await run(defaultConfig);
    assert.equal(result.success, false);
    assert.equal(result.failedFiles[0].filePath, 'broken.js');
  }
});

test('Prettier config files in the project are not loaded', async () => {
  enterProject({ 'prettier.config.mjs': "throw new Error('loaded');\n", 'a.js': 'let a;\n' });
  assert.equal((await checkFormatting(defaultConfig)).success, true);
});

test('folders are searched for files', async () => {
  const dir = enterProject({
    [NESTED]: UGLY,
    'src/deep/b.css': 'a{}\n',
    'src/dist/c.js': UGLY,
    'other.js': UGLY,
  });
  const files = ['src', NESTED];
  const { unformattedFiles } = await checkFormatting(defaultConfig, { files });
  assert.deepEqual(unformattedFiles.map((file) => file.replaceAll('\\', '/')).sort(), [
    NESTED,
    'src/deep/b.css',
  ]);
  await formatFiles(defaultConfig, { files });
  assert.equal(read(dir, NESTED), FORMATTED);
  assert.equal(read(dir, 'other.js'), UGLY);
});

test('line endings that git converts are not reported', async () => {
  const dir = enterProject({ 'a.js': "const a = 'x';\r\n" });
  git(dir, 'init', '-q');
  for (const [value, success] of [
    ['true', true],
    ['false', false],
  ] as const) {
    git(dir, 'config', 'core.autocrlf', value);
    assert.equal((await checkFormatting(defaultConfig)).success, success, value);
  }
});

test('the default commit hook covers every file type that "format" checks', async () => {
  const names = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'css', 'scss', 'less'];
  names.push('json', 'jsonc', 'md', 'mdx', 'yml', 'yaml', 'html', 'htm', 'graphql', 'gql');
  const covered = Object.keys(defaultConfig.lintStaged.config).flatMap((glob) =>
    glob.slice('*.{'.length, -1).split(','),
  );
  // Each type once: lint-staged runs overlapping patterns at the same time
  assert.deepEqual(covered.sort(), names.sort());
});

test('only staged or named files are processed', async () => {
  const dir = enterProject({ 'a.js': UGLY, 'b.md': '*  item\n', 'c.js': UGLY });
  git(dir, 'init', '-q');
  git(dir, 'add', 'b.md');

  assert.deepEqual((await checkFormatting(defaultConfig, { staged: true })).unformattedFiles, [
    'b.md',
  ]);
  await formatFiles(defaultConfig, { files: ['a.js'] });
  assert.equal(read(dir, 'a.js'), FORMATTED);
  assert.equal(read(dir, 'c.js'), UGLY);
});
