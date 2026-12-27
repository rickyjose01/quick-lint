import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';
import { createProject, exists, git, runCli } from './helpers.js';

/** Temporary projects have no node_modules, so refer to the preset by path. */
const PRESET = createRequire(import.meta.url).resolve('@commitlint/config-conventional');
const MAX_WARNINGS = '--max-warnings';
const CLEAN = 'export const answer = 42;\n';

// Each test starts processes, so run a few at the same time
describe('cli', { concurrency: 4 }, () => {
  test('check passes on a clean project', async () => {
    const dir = createProject({ 'a.jsx': CLEAN });
    const { status, stdout } = await runCli(dir, 'check');
    assert.equal(status, 0, stdout);
    assert.match(stdout, /PASS/);
  });

  test('check fails when a tool crashes', async () => {
    const dir = createProject({
      'a.js': CLEAN,
      // An invalid rule severity makes ESLint throw
      'quicklint.config.mjs': "export default { eslint: { rules: { 'no-var': 'loud' } } };\n",
    });
    const { status, stdout } = await runCli(dir, 'check');
    assert.equal(status, 1);
    assert.match(stdout, /FAIL/);
  });

  test('check fails on a file that cannot be parsed', async () => {
    const dir = createProject({ 'broken.css': 'a { color: \n' });
    const { status, stdout } = await runCli(dir, 'check');
    assert.equal(status, 1);
    assert.match(stdout, /broken\.css/);
  });

  test('every command fails on an invalid config', async () => {
    const dir = createProject({ '.quicklintrc.json': '{ "eslint": [] }', 'msg.txt': 'feat: x' });
    for (const args of [['check'], ['lint'], ['commitlint', '--edit', 'msg.txt']]) {
      const { status, stderr } = await runCli(dir, ...args);
      assert.equal(status, 1, args[0]);
      assert.match(stderr, /eslint must be an object/);
    }
  });

  test('commands that do not lint work without ESLint installed', async () => {
    const dir = createProject({ 'a.js': CLEAN });
    // Makes every import of ESLint fail
    const hook = `export async function resolve(name, context, next) {
      if (name === 'eslint') throw new Error('blocked');
      return next(name, context);
    }`;
    const register = `import { register } from 'node:module'; register(${JSON.stringify(
      `data:text/javascript,${encodeURIComponent(hook)}`,
    )});`;
    const NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(register)}`;

    assert.equal((await runCli(dir, ['--version'], { NODE_OPTIONS })).status, 0);
    const { status, stderr } = await runCli(dir, ['lint'], { NODE_OPTIONS });
    assert.equal(status, 1);
    assert.match(stderr, /ESLint could not be loaded/);
  });

  test('--max-warnings limits the number of warnings', async () => {
    const dir = createProject({ 'a.js': "console.log('x');\n" });
    for (const command of ['lint', 'check']) {
      assert.equal((await runCli(dir, command, MAX_WARNINGS, '1')).status, 0, command);
      const { status, stderr } = await runCli(dir, command, MAX_WARNINGS, '0');
      assert.equal(status, 1, command);
      assert.match(stderr, /Found 1 warning\(s\), but at most 0 are allowed/);
    }
    assert.equal((await runCli(dir, 'lint', MAX_WARNINGS, 'none')).status, 1);
  });

  test('unknown rules are reported, also when they are turned off', async () => {
    const eslint = { react: false, rules: { 'no-consol': 'off', 'react/jsx-key': 'off' } };
    const dir = createProject({ 'a.js': CLEAN, '.quicklintrc.json': JSON.stringify({ eslint }) });
    const { status, stderr } = await runCli(dir, 'lint');
    assert.equal(status, 0, stderr);
    assert.match(stderr, /Unknown rule "no-consol"\. Did you mean "no-console"\?/);
    assert.doesNotMatch(stderr, /jsx-key/);
  });

  test('a commit message path from the root of the repository is found', async () => {
    const dir = createProject({
      MSG: 'feat: add login page\n',
      'web/.quicklintrc.json': JSON.stringify({ commitlint: { extends: [PRESET] } }),
    });
    git(dir, 'init', '-q');
    assert.equal((await runCli(`${dir}/web`, 'commitlint', '--edit', 'MSG')).status, 0);
    assert.equal((await runCli(`${dir}/web`, 'commitlint', '--edit', 'NOPE')).status, 1);
  });

  test('report uses the config, and options override it', async () => {
    const report = { format: 'json', outputDir: './quality' };
    const dir = createProject({
      'a.js': CLEAN,
      '.quicklintrc.json': JSON.stringify({ sonarqube: { report } }),
    });
    assert.equal((await runCli(dir, 'report')).status, 0);
    assert.ok(exists(dir, 'quality/sonarqube-report.json'));
    assert.equal(exists(dir, 'reports'), false);

    const { stdout } = await runCli(dir, 'report', '-f', 'html', '-o', 'out');
    assert.ok(exists(dir, 'out/sonarqube-report.html'));
    assert.match(stdout, /file:\/\/\/.*\/out\/sonarqube-report\.html/);

    assert.equal((await runCli(dir, 'report', '-f', 'pdf')).status, 1);
  });

  test('commit messages are validated', async () => {
    const dir = createProject({
      good: `# ${'x'.repeat(120)}\nfeat: add login page\n# On branch main\n`,
      bad: 'added stuff\n',
      '.quicklintrc.json': JSON.stringify({ commitlint: { extends: [PRESET] } }),
    });
    assert.equal((await runCli(dir, 'commitlint', '--edit', 'good')).status, 0);
    assert.equal((await runCli(dir, 'commitlint', '--edit', 'bad')).status, 1);
  });
});
