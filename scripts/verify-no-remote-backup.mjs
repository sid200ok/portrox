/**
 * The backup system MUST NOT push to GitHub. Proven by CAPABILITY, not by words.
 *
 *   node scripts/verify-no-remote-backup.mjs
 *
 * TWO CORRECTIONS, both mine:
 *  1. The directive was half-applied once: release.sh was rewritten, then the
 *     patcher died on a daemon anchor, so the release path stopped pushing while
 *     the Studio button kept pushing. node --check passed on both and hid it.
 *  2. The replacement gate then did br.includes('push') and FAILED on five
 *     occurrences in COMMENTS and one 403 message. There was no push code. A
 *     substring denylist cannot tell code from prose.
 *
 * So this gate asserts a POSITIVE ALLOWLIST of what backup-run.mjs can do:
 * only node:child_process and node:path, only spawnSync(process.execPath, ...),
 * only the local backup-db.mjs script. Comments are irrelevant to that.
 *
 * It also proves the refusal in backup-offsite.mjs sits BEFORE the first push
 * argv token, and that no other module can reach the backup repo.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);
const read = p => readFileSync(p, 'utf8');
const all = (s, re) => [...s.matchAll(re)].map(m => m[1]);

console.log('-- what backup-run.mjs is CAPABLE of --');
const br = read('packages/cli/backup-run.mjs');

const imports = all(br, /from\s+'([^']+)'/g);
const ALLOWED = new Set(['node:child_process', 'node:path']);
const stray = imports.filter(i => !ALLOWED.has(i));
stray.length === 0
  ? ok('imports only ' + [...ALLOWED].join(', ') + ' (' + imports.length + ' total)')
  : fail('unexpected import(s): ' + stray.join(', '));

const spawns = all(br, /spawnSync\(\s*([^,]+),/g).map(s => s.trim());
spawns.length > 0 && spawns.every(s => s === 'process.execPath')
  ? ok('every spawnSync target is process.execPath (' + spawns.length + ' call site(s))')
  : fail('spawnSync targets are not all process.execPath: ' + JSON.stringify(spawns));

const scripts = all(br, /\brun\('([^']+)'\)/g);
scripts.length === 1 && scripts[0] === 'backup-db.mjs'
  ? ok('runs exactly one local script: backup-db.mjs')
  : fail('runs unexpected scripts: ' + JSON.stringify(scripts));

// Quoted tokens are argv or code. Prose says push without quotes.
for (const [label, re] of [
  ["a quoted 'git' command", /['"]git['"]/],
  ["a quoted 'push' argv token", /['"]push['"]/],
  ['a --force flag', /--force/],
  ['a network call', /\bfetch\s*\(|node:https?|node:net|node:tls/]
]) {
  re.test(br) ? fail('backup-run.mjs contains ' + label) : ok('backup-run.mjs has no ' + label);
}

br.includes('remote backup is disabled')
  ? ok('replace is refused explicitly with 403')
  : fail('replace is not refused');
br.includes("durability: 'ONE COPY")
  ? ok('return value states ONE COPY')
  : fail('return value does not state durability');

console.log('\n-- the old pusher refuses BEFORE it can push --');
const bo = read('scripts/backup-offsite.mjs');
const iGuard = bo.indexOf("process.argv.includes('--decrypt') === false");
const iPush = bo.search(/['"]push['"]/);
iGuard >= 0 ? ok('backup-offsite has the refusal') : fail('backup-offsite has no refusal');
bo.includes('remote backup is disabled by owner directive')
  ? ok('the refusal names the owner directive')
  : fail('the refusal does not name the directive');
if (iGuard >= 0 && iPush >= 0) {
  iGuard < iPush
    ? ok('the refusal precedes the first push token (guard ' + iGuard + ' < push ' + iPush + ')')
    : fail('the refusal sits AFTER a push token - it would not prevent the push');
} else if (iPush < 0) {
  ok('no push token remains in backup-offsite at all');
} else {
  fail('cannot locate the guard to compare ordering');
}

console.log('\n-- the release path --');
const rel = read('scripts/release.sh');
rel.includes('backup-offsite.mjs')
  ? fail('release.sh still invokes backup-offsite.mjs')
  : ok('release.sh never invokes the pusher');
// ASSERT THE PROPERTY, NOT THE PHRASE. This grepped the literal 'DURABILITY: ONE
// COPY', so making the banner MORE truthful - stating what this release did and
// telling the operator to verify a second copy - tripped it. The property is: the
// summary states durability, states the one copy it actually wrote, and does not
// claim a copy it did not make.
// The overclaim list is deliberately NARROW: the banner legitimately contains the
// CONDITIONAL 'a second copy exists only if you have synced one', and a loose
// pattern would flag that honest sentence as a claim.
{
  const states = /DURABILITY/.test(rel) && /ONE local copy|ONE COPY/.test(rel);
  const overclaims = /TWO COPIES|second copy is verified|second copy is guaranteed/.test(rel);
  states && !overclaims
    ? ok('the summary states durability without claiming a copy it did not make')
    : fail('release summary hides durability, or overclaims a second copy');
}

console.log('\n-- nothing else can reach the backup repo --');
const ALLOW = new Set(['scripts/backup-offsite.mjs', 'scripts/verify-no-remote-backup.mjs']);
const hits = [];
for (const d of ['packages/cli', 'scripts']) {
  for (const f of readdirSync(d)) {
    if (!f.endsWith('.mjs')) continue;
    const p = join(d, f);
    if (read(p).includes('portrox-backups') && !ALLOW.has(p)) hits.push(p);
  }
}
hits.length === 0
  ? ok('only the guarded pusher and this gate mention portrox-backups')
  : fail('these files still reference the backup repo: ' + hits.join(', '));

console.log('\n-- the Studio button still works, locally --');
read('packages/cli/studio-daemon.mjs').includes('/api/backup/run')
  ? ok('/api/backup/run is still routed (it calls the local-only choke point)')
  : fail('/api/backup/run is missing - the button would break');

console.log('\n-- no backup artifact is tracked, and none is in history --');
// .gitignore is a convenience. It does nothing for an already-tracked file and
// nothing at all for history. These two audits are the control.
const BAD = f => /(^|\/)(backups|backups-offsite|backups-[^/]*|portrox-quarantine-[^/]*)\//.test(f)
  || /\.pxb(\.|$)/.test(f) || /\.(dump|backup)$/.test(f);
const ls = spawnSync('git', ['ls-files'], { encoding: 'utf8' });
if (ls.status !== 0) fail('cannot list tracked files');
else {
  const files = String(ls.stdout).split('\n').filter(Boolean);
  const hits = files.filter(BAD);
  hits.length === 0
    ? ok('no tracked file is a backup or bundle (' + files.length + ' examined)')
    : fail('THESE TRACKED FILES ARE BACKUPS: ' + hits.join(', '));
}
const hist = spawnSync('git', ['log', '--all', '--name-only', '--pretty=format:'], { encoding: 'utf8' });
if (hist.status !== 0) fail('cannot read git history');
else {
  const hh = [...new Set(String(hist.stdout).split('\n').filter(Boolean).filter(BAD))];
  hh.length === 0
    ? ok('no backup artifact anywhere in git history')
    : fail('git HISTORY contains backup artifacts: ' + hh.slice(0, 8).join(', '));
}
const gi = read('.gitignore').split('\n').map(x => x.trim());
for (const rule of ['backups/', 'backups-offsite/', '*.pxb']) {
  gi.includes(rule) ? ok('.gitignore has ' + rule) : fail('.gitignore missing ' + rule);
}
read('.pre-commit-config.yaml').includes('forbid-backup-artifacts')
  ? ok('pre-commit refuses backup artifacts at the index')
  : fail('pre-commit has no backup refusal hook');

note('this gate proves the CODE cannot push. It does not prove a second copy exists.');
note('DURABILITY: ONE COPY. Copy backups/ off this machine yourself.');
console.log(bad === 0 ? '\nNO REMOTE BACKUP OK' : '\nNO REMOTE BACKUP BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
