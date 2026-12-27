/**
 * Run every test file. `node --test` only understands globs from Node 21 on, and it passes
 * when a pattern matches nothing, so the files are listed here.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

const files = readdirSync('test')
  .filter((name) => name.endsWith('.test.ts'))
  .map((name) => `test/${name}`);

if (files.length === 0) {
  console.error('No test files found in test/');
  process.exit(1);
}

const args = ['--import', 'tsx', '--test', ...files];
const { status } = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(status ?? 1);
