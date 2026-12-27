import assert from 'node:assert/strict';
import { test } from 'node:test';
import semver from 'semver';
import { getMissingPeers } from '../src/cli/commands/init.js';
import { defaultConfig } from '../src/config/defaults.js';
import { getPackageInfo } from '../src/utils/package-info.js';
import { createProject, exists, git, read, runCli, writeFiles } from './helpers.js';

const PACKAGE_JSON = 'package.json';
const UNREACHABLE = 'registry=http://127.0.0.1:9/\nfetch-retries=0\n';

const LINT_STAGED_FILE = '.lintstagedrc.json';
const CONFIG_FILE = 'quicklint.config.mjs';
const SCRIPTS = '*.{js,jsx,ts,tsx}';
const PRETTIER = 'prettier --write';

/** A project that needs nothing from the registry, so that `init` works offline. */
function createHost(files: Record<string, string> = {}): string {
  const dir = createProject({
    [PACKAGE_JSON]: JSON.stringify({
      name: 'host',
      devDependencies: getPackageInfo().peerDependencies,
    }),
    'node_modules/quicklint-react/package.json': '{}',
    ...files,
  });
  git(dir, 'init', '-q');
  return dir;
}

test('missing peers are requested with the version quicklint is tested with', () => {
  const peerDependencies = { eslint: '>=9', husky: '^9.0.0' };
  const devDependencies = { eslint: '^9.20.1', husky: '^9.1.7' };
  const host = { dependencies: { husky: '9' } };
  assert.deepEqual(getMissingPeers(host, { peerDependencies, devDependencies }), [
    { name: 'eslint', spec: 'eslint@^9.20.1' },
  ]);
});

test('every peer dependency is tested, within its supported range', () => {
  const { peerDependencies, devDependencies } = getPackageInfo();
  for (const [name, range] of Object.entries(peerDependencies)) {
    assert.ok(semver.subset(devDependencies[name], range), name);
  }
});

test('init twice, then an eject preview, keeps everything the user wrote', async () => {
  const own = {
    '.husky/pre-commit': 'npm run my-check\n',
    'eslint.config.mjs': 'export default [];\n',
    '.vscode/settings.json': '{\n  // mine\n  "editor.tabSize": 4\n}\n',
  };
  const dir = createHost(own);

  for (let i = 0; i < 2; i++) {
    const { status, stderr } = await runCli(dir, 'init');
    assert.equal(status, 0, stderr);
  }
  assert.equal(read(dir, '.husky/pre-commit'), 'npm run my-check\nlint-staged\n');
  assert.equal(read(dir, 'eslint.config.mjs'), own['eslint.config.mjs']);
  assert.match(read(dir, '.vscode/settings.json'), /\/\/ mine/);
  assert.deepEqual(
    read(dir, '.gitignore').match(/sonarqube-report/g),
    ['sonarqube-report'],
    'the reports are ignored, once',
  );

  const preview = await runCli(dir, 'eject', '--dry-run');
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Would remove \.lintstagedrc\.json/);
  assert.match(preview.stdout, /Would remove quicklint\.config\.mjs/);
  assert.match(preview.stdout, /Kept eslint\.config\.mjs/);
  // The project already had every peer dependency, so none of them may be uninstalled
  assert.doesNotMatch(preview.stdout, /• eslint/);
  assert.ok(exists(dir, CONFIG_FILE));
});

/** What `init` of quicklint 1.0.2 wrote with its default config. */
const LEGACY_LINT_STAGED = {
  [SCRIPTS]: ['eslint --fix', PRETTIER],
  '*.{json,md,html,yml,yaml}': [PRETTIER],
};

function legacyProject(lintStaged: object, config: object = {}): string {
  return createHost({
    '.quicklintrc.json': JSON.stringify({ prettier: {}, ...config }),
    [LINT_STAGED_FILE]: `${JSON.stringify(lintStaged, null, 2)}\n`,
  });
}

test('upgrading from 1.x updates its lint-staged config', async () => {
  const dir = legacyProject(LEGACY_LINT_STAGED);
  const { status, stdout, stderr } = await runCli(dir, 'init');
  assert.equal(status, 0, stderr);
  assert.doesNotMatch(stdout + stderr, /Kept your existing/);
  assert.deepEqual(JSON.parse(read(dir, LINT_STAGED_FILE)), defaultConfig.lintStaged.config);

  const preview = await runCli(dir, 'eject', '--dry-run');
  assert.match(preview.stdout, /Would remove \.lintstagedrc\.json/);
});

test('upgrading from 1.x recognises a lint-staged config with custom commands', async () => {
  // 1.x added the arrays of the user to its defaults
  const config = { [SCRIPTS]: [PRETTIER, 'my-lint'], '*.css': 'stylelint' };
  const dir = legacyProject(
    {
      [SCRIPTS]: ['eslint --fix', PRETTIER, 'my-lint'],
      '*.{json,md,html,yml,yaml}': [PRETTIER],
      '*.css': 'stylelint',
    },
    { lintStaged: { config } },
  );
  assert.equal((await runCli(dir, 'init')).status, 0);
  assert.deepEqual(JSON.parse(read(dir, LINT_STAGED_FILE)), {
    ...defaultConfig.lintStaged.config,
    ...config,
  });
});

test('upgrading from 1.x keeps a lint-staged config that was edited', async () => {
  const dir = legacyProject({ ...LEGACY_LINT_STAGED, '*.css': 'stylelint' });
  const before = read(dir, LINT_STAGED_FILE);
  const { stdout, stderr } = await runCli(dir, 'init');
  assert.match(stdout + stderr, /Kept your existing \.lintstagedrc\.json/);
  assert.equal(read(dir, LINT_STAGED_FILE), before);
});

test('eject removes the lint-staged config of 1.x without a state file', async () => {
  const dir = legacyProject(LEGACY_LINT_STAGED);
  const { stdout } = await runCli(dir, 'eject', '--dry-run');
  assert.match(stdout, /Would remove \.lintstagedrc\.json/);
});

test('a new project keeps a lint-staged config that looks like the one of 1.x', async () => {
  const dir = createHost({ [LINT_STAGED_FILE]: JSON.stringify(LEGACY_LINT_STAGED) });
  for (let i = 0; i < 2; i++) assert.equal((await runCli(dir, 'init')).status, 0);
  assert.deepEqual(JSON.parse(read(dir, LINT_STAGED_FILE)), LEGACY_LINT_STAGED);
});

test('init fails when packages cannot be installed', async () => {
  const pkg = '{\n  "name": "host"\n}\n';
  const dir = createHost({ [PACKAGE_JSON]: pkg, '.npmrc': UNREACHABLE });
  const { status, stdout, stderr } = await runCli(dir, 'init');
  assert.equal(status, 1);
  assert.match(stderr, /The setup is not complete/);
  assert.match(stdout, /Try manually: npm install --save-dev/);
  assert.doesNotMatch(stdout, /quicklint is ready/);
  // Otherwise every later install would fail, because husky is missing
  assert.equal(read(dir, PACKAGE_JSON), pkg);
});

test('init tells about existing Prettier and lint-staged configs', async () => {
  const dir = createHost({ '.prettierrc': 'semi: false\n', 'lint-staged.config.mjs': '' });
  const { status, stdout } = await runCli(dir, 'init');
  assert.equal(status, 0);
  assert.match(stdout, /do not use your \.prettierrc\. Copy its options/);
  assert.match(stdout, /Kept your own lint-staged config in lint-staged\.config\.mjs/);
  assert.equal(exists(dir, '.prettierrc.json'), false);
  assert.equal(exists(dir, LINT_STAGED_FILE), false);
});

test('init tells about Prettier and lint-staged settings in package.json', async () => {
  const dir = createHost();
  const pkg = { ...JSON.parse(read(dir, PACKAGE_JSON)), prettier: {}, 'lint-staged': {} };
  writeFiles(dir, { [PACKAGE_JSON]: JSON.stringify(pkg) });
  const { stdout } = await runCli(dir, 'init');
  assert.match(stdout, /do not use your package\.json/);
  assert.match(stdout, /lint-staged config in package\.json/);
});

test('init does not add a second config next to quicklint.config.ts', async () => {
  const dir = createHost({ 'quicklint.config.ts': 'export default {};\n' });
  const { status, stderr } = await runCli(dir, 'init');
  assert.equal(status, 1);
  assert.match(stderr, /quicklint\.config\.ts is not supported/);
  assert.equal(exists(dir, CONFIG_FILE), false);
});

test('init keeps an existing config in any supported format', async () => {
  const dir = createHost({ '.quicklintrc.json': '{ "husky": { "enabled": false } }' });
  assert.equal((await runCli(dir, 'init')).status, 0);
  assert.equal(exists(dir, CONFIG_FILE), false);
  assert.equal(exists(dir, '.husky'), false);
});

test('init creates a .js config only in ES module packages', async () => {
  const dir = createHost();
  const pkg = JSON.parse(read(dir, PACKAGE_JSON));
  writeFiles(dir, { [PACKAGE_JSON]: JSON.stringify({ ...pkg, type: 'module' }) });
  assert.equal((await runCli(dir, 'init')).status, 0);
  assert.ok(exists(dir, 'quicklint.config.js'));
});
