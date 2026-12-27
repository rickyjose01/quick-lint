import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripComments } from '../src/adapters/commitlint.js';

const LONG = 'x'.repeat(120);

test('comments that git removes are not part of the commit message', () => {
  assert.equal(stripComments(`# comment\nfeat: x\n\nbody\n# ${LONG}\n`), 'feat: x\n\nbody');
  assert.equal(stripComments('fix: close #12\r\n\r\n# comment\r\n'), 'fix: close #12');
  assert.equal(
    stripComments('; comment\nfeat: x\n\n#12 is related\n', ';'),
    'feat: x\n\n#12 is related',
  );
});

test('the diff of "git commit -v" is not part of the commit message', () => {
  const scissors = '# ------------------------ >8 ------------------------';
  assert.equal(stripComments(`feat: x\n\n${scissors}\n# Do not modify\n+${LONG}\n`), 'feat: x');
});
