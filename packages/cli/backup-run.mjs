/**
 * Run the backup from the Studio. UI-only operation: no terminal needed.
 *
 * OWNER DIRECTIVE: the backup system MUST NOT push to GitHub. This module has
 * NO git import, NO network call and NO remote branch. It runs the local
 * fail-closed snapshot and nothing else. `replace`, which used to force-push a
 * single bundle over remote history, is refused outright.
 *
 * This is the single choke point. The daemon calls runBackup(); because this
 * cannot push, the Studio button cannot push either - no daemon patch needed,
 * no second place for the guarantee to drift.
 *
 * Durability is ONE copy on this machine. The return value says so explicitly
 * so the UI can show it rather than imply a second copy exists.
 *
 * The local snapshot needs no encryption key, so hasKey() is no longer a
 * precondition. A key was only ever needed for the remote bundle.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

export class RunError extends Error { constructor(m, c) { super(m); this.code = c || 400; } }
const tail = (s, n = 12) => String(s || '').trim().split('\n').slice(-n).join('\n');

export async function runBackup(repo, { replace = false } = {}) {
  if (replace === true) {
    throw new RunError('remote backup is disabled - nothing is pushed to GitHub, and remote history cannot be replaced', 403);
  }
  const steps = [];
  const run = (script) => {
    const r = spawnSync(process.execPath, [join(repo, 'scripts', script)], { cwd: repo, encoding: 'utf8', timeout: 300000 });
    steps.push({ script, ok: r.status === 0, log: tail(String(r.stdout || '') + String(r.stderr || '')) });
    return r.status === 0;
  };
  const ok = run('backup-db.mjs');
  return {
    ok,
    remote: false,
    durability: 'ONE COPY - backups are local to this machine only',
    steps
  };
}
