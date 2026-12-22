// A code task writes in its own branch (V2 / O1): the project only changes on approve; discard leaves it as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.env.KEITA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keita-wt-'));
const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'keita-proj-')));
const g = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' });
g('init', '-q', '-b', 'main');
fs.writeFileSync(path.join(repo, 'a.md'), 'one\n');
g('add', '.'); g('commit', '-qm', 'start');

const { state } = await import('../../../server/core/store.ts');
const { createTask } = await import('../../../server/team/agents.ts');
const { writeProjectFile, editFile } = await import('../../../server/code/writer.ts');
const { readProject } = await import('../../../server/code/projects.ts');
const wt = await import('../../../server/code/worktrees.ts');

state.settings.codeEditing = true;
state.settings.projetosEscrita = [repo];
state.settings.projetosPermitidos = [repo];
state.departments.push({ id: 'dep_wt', name: 'Code', capabilities: ['write_code'] });
const agent = { id: 'ag_wt', name: 'Dev', departmentId: 'dep_wt', model: 'simulacao', rank: 'agente' };
state.agents.push(agent);

test('writes go to the branch; approving merges them and closes the worktree', async () => {
  const task = createTask({ agentId: agent.id, title: 'Add notes', description: '' }) as any;
  await wt.workspaceScope.run({ task }, async () => {
    await writeProjectFile(agent, path.join(repo, 'b.md'), 'new file\n', 'add b');
    await editFile(agent, path.join(repo, 'a.md'), 'one', 'two', 'edit a');
    assert.match(readProject(path.join(repo, 'b.md'), undefined, undefined), /new file/, 'the task reads its own copy');
  });
  assert.ok(!fs.existsSync(path.join(repo, 'b.md')), 'the project is untouched before approval');
  assert.equal(fs.readFileSync(path.join(repo, 'a.md'), 'utf8'), 'one\n');
  const [d] = await wt.workspaceDiff(task);
  assert.deepEqual(d.files.sort(), ['a.md', 'b.md']);
  assert.match(d.diff, /^\+two$/m);
  const merged = await wt.mergeWorkspaces(task);
  assert.equal(merged.length, 1);
  assert.equal(fs.readFileSync(path.join(repo, 'a.md'), 'utf8').replace(/\r\n/g, '\n'), 'two\n');
  assert.ok(fs.existsSync(path.join(repo, 'b.md')));
  assert.equal(task.workspaces, undefined);
  assert.doesNotMatch(g('branch'), /keita\//, 'the branch is deleted after merging');
});

test('discarding throws the branch away', async () => {
  const task = createTask({ agentId: agent.id, title: 'Try something', description: '' }) as any;
  await wt.workspaceScope.run({ task }, () => writeProjectFile(agent, path.join(repo, 'c.md'), 'maybe\n', 'try'));
  await wt.discardWorkspaces(task);
  assert.ok(!fs.existsSync(path.join(repo, 'c.md')));
  assert.doesNotMatch(g('branch'), /keita\//);
});

test('subtasks share the branch of the task at the top', async () => {
  const parent = createTask({ agentId: agent.id, title: 'Big change', description: '' }) as any;
  const sub = createTask({ agentId: agent.id, title: 'Part', description: '', parentId: parent.id }) as any;
  await wt.workspaceScope.run({ task: sub }, () => writeProjectFile(agent, path.join(repo, 'd.md'), 'part\n', 'part'));
  assert.ok(parent.workspaces, 'the branch belongs to the top task');
  assert.equal(sub.workspaces, undefined);
  await wt.discardWorkspaces(parent);
});
