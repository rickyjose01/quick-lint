import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import sonarjs from 'eslint-plugin-sonarjs';
import { runEslint } from '../src/adapters/eslint.js';
import {
  BUG_RULES,
  buildSonarReport,
  categorizeRule,
  extractSonarResult,
  VULNERABILITY_RULES,
} from '../src/adapters/sonarqube.js';
import { defaultConfig } from '../src/config/defaults.js';
import { getStagedFiles } from '../src/utils/git.js';
import { configWith, enterProject, git } from './helpers.js';

const BAD = 'var x = 1;\nexport default x;\n';

function lintedFiles(dir: string, files: Array<{ filePath: string }>): string[] {
  return files.map((f) => path.relative(dir, f.filePath).replaceAll('\\', '/')).sort();
}

test('every React source file type is linted, and build output is not', async () => {
  const dir = enterProject({
    'src/a.js': BAD,
    'src/b.jsx': `${BAD}export const B = () => <img />;\n`,
    'src/c.ts': BAD,
    'src/d.tsx': BAD,
    'packages/x/dist/e.js': BAD,
    'public/f.min.js': BAD,
  });
  const result = await runEslint(defaultConfig);
  assert.deepEqual(lintedFiles(dir, result.files), [
    'src/a.js',
    'src/b.jsx',
    'src/c.ts',
    'src/d.tsx',
  ]);
  const rules = result.files.flatMap((f) => f.messages.map((m) => m.ruleId));
  assert.ok(rules.includes('jsx-a11y/alt-text'));
});

test('.jsx files are linted without TypeScript support', async () => {
  const dir = enterProject({ 'b.jsx': `${BAD}export const B = () => <b />;\n` });
  const result = await runEslint(configWith({ eslint: { typescript: false } }));
  assert.deepEqual(lintedFiles(dir, result.files), ['b.jsx']);
});

test('files in .gitignore are not linted, unless the config includes them', async () => {
  const dir = enterProject({
    '.gitignore': '/out/\nstorybook-static\n',
    'out/a.js': BAD,
    'packages/x/storybook-static/b.js': BAD,
    'src/out/c.js': BAD,
  });
  const result = await runEslint(defaultConfig);
  assert.deepEqual(lintedFiles(dir, result.files), ['src/out/c.js']);

  const config = configWith({ eslint: { ignorePatterns: ['!out/'] } });
  assert.deepEqual(lintedFiles(dir, (await runEslint(config)).files), ['out/a.js', 'src/out/c.js']);
});

test('require() is allowed in CommonJS files and for assets', async () => {
  const dir = enterProject({
    'server.js': "const fs = require('node:fs');\nmodule.exports = fs;\n",
    'tool.cjs': "module.exports = require('node:os');\n",
    'Logo.tsx': "export const logo: unknown = require('../assets/logo.png');\n",
    'bad.ts': "export const fs: unknown = require('node:fs');\n",
  });
  const result = await runEslint(defaultConfig);
  assert.deepEqual(lintedFiles(dir, result.files), ['bad.ts']);
});

test('undefined variables are reported in JavaScript', async () => {
  const dir = enterProject({
    'a.js': 'export const total = taxRat + 1;\n',
    'b.jsx': 'export const B = () => <Missing />;\n',
    'c.ts': 'export const c: NodeJS.Platform = missingInTypeScript;\n',
    'ok.js': 'export default [process.env, window, require, __DEV__, gtag];\n',
    'ok.test.js': "it('x', () => expect(vi.fn()).toBe(jest.fn()));\n",
    'tests/data.json': '{}',
    'tsconfig.test.json': '{}',
    'e2e/ok.cy.js': "it('x', () => cy.visit('/'));\n",
  });
  const config = configWith({ eslint: { globals: { gtag: 'readonly' } } });
  const { files } = await runEslint(config);
  assert.ok(!files.some(({ filePath }) => filePath.endsWith('.json')));
  const undefinedNames = files.filter(({ messages }) =>
    messages.some(({ ruleId }) => ruleId?.endsWith('no-undef')),
  );
  assert.deepEqual(lintedFiles(dir, undefinedNames), ['a.js', 'b.jsx']);
});

test('nothing to lint is fine, a misspelled file name is not', async () => {
  enterProject({ 'README.md': '# Hi\n', 'dist/a.js': BAD });
  assert.equal((await runEslint(defaultConfig)).success, true);
  assert.equal((await runEslint(defaultConfig, { files: ['dist/a.js'] })).success, true);
  await assert.rejects(runEslint(defaultConfig, { files: ['typo.js'] }));
});

test('staged files are found from a subfolder, with any file name', async () => {
  const name = 'käse und brot.js';
  const dir = enterProject({ [`packages/app/${name}`]: BAD, 'other.js': BAD });
  git(dir, 'init', '-q');
  git(dir, 'add', '.');
  process.chdir(path.join(dir, 'packages/app'));

  assert.deepEqual(getStagedFiles(), [name]);
  const result = await runEslint(defaultConfig, { staged: true });
  assert.equal(result.files.length, 1);
  assert.ok(result.errorCount > 0);
});

test('a git failure is not reported as "nothing staged"', () => {
  enterProject({});
  assert.throws(() => getStagedFiles(), /Could not list staged files/);
});

test('Sonar categories only list rules that exist', () => {
  const unknown = [...BUG_RULES, ...VULNERABILITY_RULES].filter(
    (name) => !Object.hasOwn(sonarjs.rules, name),
  );
  assert.deepEqual(unknown, []);
});

test('Sonar issues are categorised and counted', () => {
  assert.equal(categorizeRule('sonarjs/sql-queries'), 'vulnerability');
  assert.equal(categorizeRule('sonarjs/aws-iam-public-access'), 'vulnerability');
  assert.equal(categorizeRule('sonarjs/no-identical-conditions'), 'bug');
  assert.equal(categorizeRule('sonarjs/cognitive-complexity'), 'code_smell');

  const message = { severity: 'error' as const, message: '', line: 1, column: 1 };
  const sonar = extractSonarResult({
    tool: 'eslint',
    success: false,
    errorCount: 3,
    warningCount: 0,
    fixableCount: 0,
    duration: 5,
    files: [
      {
        filePath: 'a.js',
        messages: ['no-var', 'sonarjs/os-command', 'sonarjs/no-dead-store'].map((ruleId) => ({
          ...message,
          ruleId,
        })),
      },
    ],
  });
  assert.equal(sonar.errorCount, 2);
  const report = buildSonarReport(sonar);
  assert.deepEqual(report.summary, {
    bugs: 0,
    vulnerabilities: 1,
    codeSmells: 1,
    totalIssues: 2,
  });
  assert.equal(report.files[0].issues[0].severity, 'critical');

  const absolute = { ...sonar, files: [{ ...sonar.files[0], filePath: path.resolve('src/a.js') }] };
  assert.equal(buildSonarReport(absolute).files[0].filePath, 'src/a.js');
});
