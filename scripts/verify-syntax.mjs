/**
 * Every module must PARSE before any other gate runs.
 *
 *   node scripts/verify-syntax.mjs
 *
 * WHY: a gate shipped with a missing ']' and was registered because the guard
 * tested file EXISTENCE, not validity. The suite then spent four minutes
 * discovering what `node --check` had already reported in one second. Existence
 * is a proxy; parsing is the property. This runs FIRST so the failure names the
 * file immediately instead of surfacing as a downstream gate crash.
 *
 * It checks syntax only. It does not resolve identifiers, execute code, or prove
 * behaviour - those are the other gates' job, and rendering is a human's.
 */
import { readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const DIRS = ['packages/cli', 'packages/core', 'scripts'];
let bad = 0, n = 0;
const files = [];
for (const d of DIRS) {
  if (!existsSync(d)) continue;
  for (const f of readdirSync(d)) {
    if (!f.endsWith('.mjs')) continue;
    const p = join(d, f);
    try { if (statSync(p).isFile()) files.push(p); } catch {}
  }
}
files.sort();
for (const p of files) {
  n++;
  const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
  if (r.status !== 0) {
    bad++;
    const msg = String(r.stderr || r.stdout || '').split('\n').filter(l => l.trim()).slice(0, 4).join(' | ');
    console.log('FAIL ' + p + ' :: ' + msg);
  }
}
console.log(bad === 0 ? 'OK   ' + n + ' module(s) parse' : '');
console.log('NOTE syntax only - identifiers, behaviour and rendering are other gates.');
console.log(bad === 0 ? '\nSYNTAX OK (' + n + ' modules)' : '\nSYNTAX BAD=' + bad + ' of ' + n);
process.exit(bad === 0 ? 0 : 1);
