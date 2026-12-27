/**
 * Run every test file. `node --test` only understands globs from Node 21 on, and it passes
 * when a pattern matches nothing, so the files are listed here.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

const files = readdirSync('test')
  .filter((name) => name.endsWith('.test.ts'))
  .map((name) => `test/${name}`);

if (files.length === 0) throw new Error('No test files found in test/');

// Removed here, because on Windows a test process cannot delete folders it still has open
const projects = mkdtempSync(path.join(tmpdir(), 'quicklint-test-'));
try {
  const { status } = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files], {
    stdio: 'inherit',
    env: { ...process.env, QUICKLINT_TEST_DIR: projects },
  });
  process.exitCode = status ?? 1;
} finally {
  rmSync(projects, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
