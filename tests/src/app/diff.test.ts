import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUnified, notesText } from '../../../src/app/diff.ts';

const DIFF = `diff --git a/a.md b/a.md
index 5626abf..f719efd 100644
--- a/a.md
+++ b/a.md
@@ -1,3 +1,3 @@
 keep
-one
+two
 end
diff --git a/b.md b/b.md
new file mode 100644
index 0000000..3e75765
--- /dev/null
+++ b/b.md
@@ -0,0 +1,2 @@
+new
+file
\\ No newline at end of file
`;

test('files, counts and line numbers come out of a git diff', () => {
  const [a, b] = parseUnified(DIFF);
  assert.equal(a.path, 'a.md');
  assert.deepEqual([a.added, a.removed], [1, 1]);
  assert.deepEqual(a.hunks[0].lines.map((l) => [l.kind, l.oldNo, l.newNo]), [['ctx', 1, 1], ['del', 2, null], ['add', null, 2], ['ctx', 3, 3]]);
  assert.equal(b.path, 'b.md');
  assert.deepEqual(b.hunks[0].lines.map((l) => [l.text, l.newNo]), [['new', 1], ['file', 2]]);
});

test('notes become the change request', () => {
  assert.equal(notesText([{ path: 'a.md', line: 2, quote: ' two ', note: 'Use three ' }]), 'Notes on the code (file:line):\n- a.md:2 (`two`): Use three');
  assert.equal(notesText([]), '');
});
