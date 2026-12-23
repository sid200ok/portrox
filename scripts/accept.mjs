/**
 * Human acceptance, guided. Eight attestations instead of twenty-nine ticks.
 *
 *   node scripts/accept.mjs                     # status, Studio URL, next section
 *   node scripts/accept.mjs --open              # also launch the browser
 *   node scripts/accept.mjs --section 8 --i-did-it
 *   node scripts/accept.mjs --sign              # refuses while anything is open
 *
 * WHY: the launch gate has stayed open for six turns because recording it took
 * twenty-nine separate commands. Friction, not disagreement. This consolidates
 * recording to one command per section WITHOUT weakening the guard:
 *
 *   - --i-did-it is mandatory and every box being attested is printed in full,
 *     so the operator sees exactly what they are signing for.
 *   - OPTIONAL boxes are never auto-ticked.
 *   - --sign refuses while any required box is open, and re-runs
 *     verify-acceptance afterwards so the record is proven, not asserted.
 *
 * It cannot know whether you actually looked. It prints what you claim, and the
 * consistency gate guards the rest. That limit is stated, not hidden.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { artifactDigest } from './artifact-digest.mjs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pxHome } from '../packages/core/paths.mjs';

const F = 'docs/LAUNCH.md';
if (!existsSync(F)) { console.log('FAIL ' + F + ' not found - run from the repo root'); process.exit(1); }
const argv = process.argv.slice(2);
const si = argv.indexOf('--section');
const SEC = si > -1 ? String(argv[si + 1] || '') : null;
const ATTEST = argv.includes('--i-did-it');
const SIGN = argv.includes('--sign');
const WANT_OPEN = argv.includes('--open') || argv.length === 0;

const lines = readFileSync(F, 'utf8').split('\n');
const sections = new Map();
let cur = null;
lines.forEach((l, i) => {
  const h = /^## (\d+)\.\s*(.*)$/.exec(l);
  if (h) { cur = h[1]; sections.set(cur, { title: h[2], boxes: [] }); return; }
  if (/^## /.test(l)) { cur = null; return; }
  if (!cur) return;
  const m = /^\s*- \[( |x)\]\s*(.*)$/.exec(l);
  if (m) sections.get(cur).boxes.push({ i, done: m[1] === 'x', text: m[2], optional: /OPTIONAL/.test(m[2]) });
});

const req = b => !b.optional;
const allBoxes = [...sections.values()].flatMap(s => s.boxes);
const openReq = allBoxes.filter(b => req(b) && !b.done);

function studioUrl() {
  try {
    const st = JSON.parse(readFileSync(join(pxHome(), 'state.json'), 'utf8'));
    return st.url || ('http://127.0.0.1:' + st.port);
  } catch { return null; }
}
function openBrowser(url) {
  const wsl = existsSync('/proc/version') && /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
  const r = wsl ? spawnSync('cmd.exe', ['/c', 'start', '', url], { encoding: 'utf8' })
                : spawnSync('xdg-open', [url], { encoding: 'utf8' });
  console.log(r.status === 0 ? 'browser launched' : 'open this URL yourself');
}

if (SIGN) {
  if (openReq.length) {
    console.log('REFUSING to sign: ' + openReq.length + ' required box(es) still open.');
    for (const b of openReq.slice(0, 6)) console.log('  - ' + b.text);
    if (openReq.length > 6) console.log('  ... and ' + (openReq.length - 6) + ' more');
    process.exit(1);
  }
  const sha = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  if (!sha) { console.log('FAIL cannot read HEAD'); process.exit(1); }
  let who = 'the owner';
  try {
    for (const id of readdirSync('sites')) {
      const p = join('sites', id, 'data', 'profile.json');
      if (existsSync(p)) { who = JSON.parse(readFileSync(p, 'utf8')).full_name || who; break; }
    }
  } catch {}
  // The commit id is provenance. WHAT WAS CHECKED is the artifact CONTENT, so the
  // digest is the staleness control. Signing a commit and diffing the tree against
  // it deadlocked: any artifact edit was dirty, re-signing stayed dirty, and
  // committing required the release which required the gate. A digest is stable
  // across a commit and moves only when the bytes move.
  const line = 'Current sign-off:  ' + who + '  commit ' + sha + '  artifact ' + artifactDigest() + '  date ' + new Date().toISOString().slice(0, 10);
  const src = lines.join('\n');
  const out = src.replace(/^Current sign-off:.*$/m, line);
  if (out === src && !/^Current sign-off:/m.test(src)) { console.log('FAIL no sign-off line found'); process.exit(1); }
  writeFileSync(F, out.replace(/\n*$/, '\n'));
  console.log(line);
  const v = spawnSync(process.execPath, ['scripts/verify-acceptance.mjs'], { stdio: 'inherit' });
  process.exit(v.status === 0 ? 0 : 1);
}

if (SEC) {
  const s = sections.get(SEC);
  if (!s) { console.log('FAIL no section ' + SEC + '. Sections: ' + [...sections.keys()].join(', ')); process.exit(1); }
  const todo = s.boxes.filter(b => req(b) && !b.done);
  if (!todo.length) { console.log('section ' + SEC + ' already complete'); process.exit(0); }
  if (!ATTEST) {
    console.log('Section ' + SEC + ' - ' + s.title);
    console.log('These ' + todo.length + ' checks would be recorded as DONE:');
    for (const b of todo) console.log('  - ' + b.text);
    console.log('\nNothing recorded. If you performed them all:');
    console.log('  node scripts/accept.mjs --section ' + SEC + ' --i-did-it');
    process.exit(0);
  }
  for (const b of todo) { lines[b.i] = lines[b.i].replace('- [ ]', '- [x]'); console.log('attested: ' + b.text); }
  writeFileSync(F, lines.join('\n').replace(/\n*$/, '\n'));
  const left = allBoxes.filter(b => req(b) && !b.done).length - todo.length;
  console.log('\n' + todo.length + ' recorded. ' + left + ' required check(s) remain.');
  process.exit(0);
}

console.log('=== acceptance status ===');
for (const [n, s] of sections) {
  const r = s.boxes.filter(req);
  const d = r.filter(b => b.done).length;
  console.log((d === r.length ? '  done  ' : '  OPEN  ') + n + '. ' + s.title + '  (' + d + '/' + r.length + ')');
}
console.log('\nrequired open: ' + openReq.length + ' | optional open: ' + allBoxes.filter(b => b.optional && !b.done).length);
const url = studioUrl();
if (url) { console.log('Studio: ' + url); if (WANT_OPEN) openBrowser(url); }
else console.log('Studio not running - run: portrox start');
const next = [...sections].find(([, s]) => s.boxes.some(b => req(b) && !b.done));
if (next) {
  console.log('\nNext section ' + next[0] + ' - ' + next[1].title + ':');
  for (const b of next[1].boxes.filter(b => req(b) && !b.done)) console.log('  - ' + b.text);
  console.log('\nWhen done:  node scripts/accept.mjs --section ' + next[0] + ' --i-did-it');
} else {
  console.log('\nEvery required check recorded. Sign with:  node scripts/accept.mjs --sign');
}
console.log('\nThis tool records your attestation. It cannot verify you looked.');
process.exit(0);
