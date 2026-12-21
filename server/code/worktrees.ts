// One git worktree per code task (V2 / O1, decision D16; idea from Orca).
// The first file an agent writes in a task opens a branch `keita/<task>` in its own folder (data/worktrees);
// every write, read and check of that task goes there, so parallel tasks don't step on each other and the
// project only changes when the owner approves the deliverable (merge). "Ask for a change" keeps the same branch.
// Subtasks share the branch of the task at the top of their tree. Without git, writes go to the project as before.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DATA_DIR } from '../core/paths.ts';
import { state } from '../core/store.ts';

export interface Workspace { dir: string; branch: string; base: string; createdAt: number }

/** The task running the current tool call (set by commonTool). */
export const workspaceScope = new AsyncLocalStorage<{ task: any }>();

/** The task at the top of the tree: its branch is the one the whole tree works on. */
export function rootTaskOf(task: any) {
  let t = task;
  for (let i = 0; t?.parentId && i < 10; i++) {
    const parent = state.tasks.find((x) => x.id === t.parentId);
    if (!parent) break;
    t = parent;
  }
  return t;
}

const key = (rootDir: string) => path.resolve(rootDir);
const scopeRoot = () => { const t = workspaceScope.getStore()?.task; return t ? rootTaskOf(t) : null; };

/** The worktree of the current task for a project root, if it already exists. */
export function currentWorkspace(rootDir: string): Workspace | null {
  const ws = scopeRoot()?.workspaces?.[key(rootDir)];
  return ws && fs.existsSync(ws.dir) ? ws : null;
}

/** Path inside the worktree for a path inside the project root (or the same path when there is no worktree). */
export function remap(rootDir: string, absPath: string): string {
  const ws = currentWorkspace(rootDir);
  if (!ws) return absPath;
  const rel = path.relative(path.resolve(rootDir), path.resolve(absPath));
  if (rel.startsWith('..') || path.isAbsolute(rel)) return absPath;
  return path.join(ws.dir, rel);
}

export function git(args: string[], cwd: string, timeoutMs = 30000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    let ch;
    try { ch = spawn('git', args, { cwd, windowsHide: true }); } catch (e) { return resolve({ code: -1, out: e.message }); }
    const t = setTimeout(() => { ch.kill(); resolve({ code: -2, out: out + '\n[timed out]' }); }, timeoutMs);
    ch.stdout.on('data', (d) => (out += d));
    ch.stderr.on('data', (d) => (out += d));
    ch.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    ch.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}

/** Commit with a fallback identity when the PC has none (does not change the git config). */
async function gitWithIdentity(args: string[], cwd: string) {
  let r = await git(args, cwd);
  if (r.code !== 0 && /identity|user\.name|user\.email|tell me who you are/i.test(r.out)) {
    r = await git(['-c', 'user.name=Keita Agents', '-c', 'user.email=agentes@keita.local', ...args], cwd);
  }
  return r;
}

const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(-40) || 'project';

/** Links the project's node_modules into the worktree so builds and tests work there. */
function linkDependencies(rootDir: string, dir: string) {
  const src = path.join(rootDir, 'node_modules'), link = path.join(dir, 'node_modules');
  if (!fs.existsSync(src) || fs.existsSync(link)) return;
  try { fs.symlinkSync(src, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* checks may fail without it; writes still work */ }
}
function unlinkDependencies(dir: string) {
  const link = path.join(dir, 'node_modules');
  try {
    if (fs.lstatSync(link).isSymbolicLink() || process.platform === 'win32') fs.unlinkSync(link); // removes the link only, never the project's folder
  } catch { /* no link */ }
}

/** Opens the task's worktree for this project root on the first write. Null = not a git repository (write in place). */
export async function ensureWorkspace(rootDir: string): Promise<Workspace | null> {
  const root = scopeRoot();
  if (!root) return null;
  const existing = currentWorkspace(rootDir);
  if (existing) return existing;
  const inside = await git(['rev-parse', '--is-inside-work-tree'], rootDir, 15000);
  if (inside.code !== 0) return null;
  const base = (await git(['rev-parse', 'HEAD'], rootDir, 15000)).out.trim();
  if (!/^[0-9a-f]{40}$/.test(base)) return null; // repository without commits
  const branch = `keita/${root.id}`;
  const dir = path.join(DATA_DIR, 'worktrees', `${slugOf(path.basename(rootDir))}-${root.id}`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const branchExists = (await git(['rev-parse', '--verify', '--quiet', branch], rootDir, 15000)).code === 0;
  const add = await git(branchExists ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '-b', branch, dir, base], rootDir, 60000);
  if (add.code !== 0) throw new Error(`Could not open a separate branch for this task: ${add.out.trim().slice(0, 300)}`);
  linkDependencies(rootDir, dir);
  const ws: Workspace = { dir, branch, base, createdAt: Date.now() };
  root.workspaces = { ...(root.workspaces ?? {}), [key(rootDir)]: ws };
  return ws;
}

/** Changes of the task's branches against where they started (unified diff per project). */
export async function workspaceDiff(task: any): Promise<{ root: string; branch: string; diff: string; files: string[] }[]> {
  const root = rootTaskOf(task);
  const out = [];
  for (const [rootDir, ws] of Object.entries<Workspace>(root?.workspaces ?? {})) {
    const cwd = fs.existsSync(ws.dir) ? ws.dir : rootDir;
    const range = `${ws.base}..${ws.branch}`;
    const diff = await git(['diff', '--no-color', '--no-ext-diff', '-U3', range], cwd, 60000);
    const names = await git(['diff', '--name-only', range], cwd, 30000);
    out.push({ root: rootDir, branch: ws.branch, diff: diff.code === 0 ? diff.out.slice(0, 400000) : '', files: names.out.split('\n').map((s) => s.trim()).filter(Boolean) });
  }
  return out;
}

async function removeWorkspace(rootDir: string, ws: Workspace, deleteBranch: 'merged' | 'force') {
  unlinkDependencies(ws.dir);
  await git(['worktree', 'remove', '--force', ws.dir], rootDir, 60000);
  await git(['worktree', 'prune'], rootDir, 30000);
  await git(['branch', deleteBranch === 'force' ? '-D' : '-d', ws.branch], rootDir, 30000);
}

/** Approve: merges each branch into the project (a merge commit) and closes the worktree. */
export async function mergeWorkspaces(task: any): Promise<string[]> {
  const root = rootTaskOf(task);
  const done: string[] = [];
  for (const [rootDir, ws] of Object.entries<Workspace>(root?.workspaces ?? {})) {
    const ahead = await git(['rev-list', '--count', `${ws.base}..${ws.branch}`], rootDir, 15000);
    if (ahead.code === 0 && ahead.out.trim() !== '0') {
      const m = await gitWithIdentity(['merge', '--no-ff', '--no-edit', '-m', `keita: ${String(root.title).slice(0, 80)} (${ws.branch})`, ws.branch], rootDir);
      if (m.code !== 0) {
        await git(['merge', '--abort'], rootDir, 15000);
        throw new Error(`Could not merge ${ws.branch} into ${path.basename(rootDir)}: ${m.out.trim().split('\n').slice(-3).join(' ').slice(0, 300)}. Commit or set aside your own changes there and approve again.`);
      }
      done.push(`${ws.branch} → ${path.basename(rootDir)}`);
    }
    await removeWorkspace(rootDir, ws, 'merged');
    delete root.workspaces[rootDir];
  }
  if (root && root.workspaces && !Object.keys(root.workspaces).length) delete root.workspaces;
  return done;
}

/** Discard: closes the worktrees and deletes the branches; the project stays as it was. */
export async function discardWorkspaces(task: any) {
  const root = rootTaskOf(task);
  for (const [rootDir, ws] of Object.entries<Workspace>(root?.workspaces ?? {})) await removeWorkspace(rootDir, ws, 'force');
  if (root) delete root.workspaces;
}
