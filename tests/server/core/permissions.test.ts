import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultFor } from '../../../server/core/mcp.ts';

test('a new tool starts by what it does: read always, merge and delete blocked, the rest asks first', () => {
  const ask = { defaultPermission: 'ask' as const };
  assert.equal(defaultFor(ask, 'get_file_contents'), 'allow');
  assert.equal(defaultFor(ask, 'search_code'), 'allow');
  assert.equal(defaultFor(ask, 'create_issue'), 'ask');
  assert.equal(defaultFor(ask, 'merge_pull_request'), 'block');
  assert.equal(defaultFor(ask, 'delete_branch'), 'block');
  assert.equal(defaultFor({ defaultPermission: 'allow' }, 'delete_branch'), 'allow'); // the owner's choice wins
});
