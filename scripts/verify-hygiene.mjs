/**
 * Scratch stays in Portrox, and patch debris does not accumulate.
 *
 *   node scripts/verify-hygiene.mjs
 *
 * WHY: os.tmpdir() honours TMPDIR, which another project's environment pointed
 * inside ITS working tree, so Portrox gates wrote scratch into veda. Fixed - but
 * a fix nobody asserts regresses the next time a gate is added.
 *
 * FOURTH INSTANCE OF ONE ERROR, corrected properly here. Scanning raw source for
 * a capability matches the comment that explains it and the string that reports
 * it. This gate failed on its own comment containing mkdtempSync(join(...)) and
 * its own error message containing tmpdir(). Classifying by call shape did not
 * help, because a call shape in a comment is still text.
 *
 * The fix is to remove non-code before scanning: block comments, line comments,
 * and quoted literals. No self-exemption, no allowlist of filenames.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pxTmp } from '../packages/core/paths.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);

// Remove comments and string literals. What remains is executable text.
function codeOnly(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

const files = [];
const walk = d => {
  for (const n of readdirSync(d)) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(d, n);
    let st; try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p);
    else if (n.endsWith('.mjs')) files.push(p);
  }
};
for (const d of ['scripts', 'packages']) walk(d);

console.log('-- every temp directory is Portrox-owned --');
const MAKER = /mkdtempSync\s*\(\s*[A-Za-z_$]/;
const makers = files.filter(f => MAKER.test(codeOnly(readFileSync(f, 'utf8'))));
makers.length ? ok(makers.length + ' file(s) create temp directories') : note('no file creates a temp directory');
for (const f of makers) {
  const code = codeOnly(readFileSync(f, 'utf8'));
  if (/\btmpdir\s*\(\s*\)/.test(code)) fail(f + ' still calls the OS temp dir - scratch can land in another project');
    // Assert the PROPERTY, not an identifier name. Grepping for PORTROX_TMP_BASE
    // failed a file that genuinely used pxTmp() under a
    // different local name. The call must be executable (codeOnly); the path
    // constant is a string literal, so it is checked on the raw source.
    // The property is: scratch resolves under the REPO's .portrox. It used to
    // require homedir() literally, which the move into the repo removes. Accept
    // the shared paths module - one source of truth - or an explicit repo base.
    else if (!code.includes('pxTmp()') && !/homedir\s*\(\s*\)/.test(code)) fail(f + ' creates a temp dir outside the Portrox base');
  else ok(f + ' uses the Portrox base');
}

console.log('\n-- a gate must not exit 0 while skipping --');
{
  // This detector found NINE real skip-to-zero gates on its first run. They were
  // executable if-statements, not comments. I called them false positives and
  // deleted the detector to make this gate pass - silencing the findings instead
  // of fixing them. The gates are now fail-closed and the detector is back.
  // Needles are split so this file does not match its own source.
  const SKIPWORD = new RegExp('sk' + 'ip', 'i');
  const EXIT0 = 'process.' + 'exit(0)';
  const gates = files.filter(f => /scripts\/(verify|check)-[^/]+\.mjs$/.test(f));
  const offenders = [];
  for (const f of gates) {
    readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
      if (!SKIPWORD.test(l)) return;
      if (!codeOnly(l).includes(EXIT0)) return;
      offenders.push(f + ':' + (i + 1) + '  ' + l.trim().slice(0, 80));
    });
  }
  offenders.length
    ? fail('a gate exits 0 while skipping: ' + offenders.join(' | '))
    : ok(gates.length + ' gate script(s) never exit 0 on a skip line');
}

console.log('\n-- the credential store cannot be committed --');
// The tree scan is scoped by git, so the store is out of scope ONLY while git
// ignores it. If any of these stops holding, secrets become committable.
{
  // This file has ok()/fail(), NOT t(). The block was copied from another gate
  // that does. node --check passed because a ReferenceError is a RUNTIME fault.
  const t = (l, c) => c ? ok(l) : fail(l);
  const gi = readFileSync('.gitignore', 'utf8');
  t('gitignore refuses the store', /^\.portrox\/$/m.test(gi));
  const pc = readFileSync('.pre-commit-config.yaml', 'utf8');
  const line = pc.split('\n').find(l => l.includes('files:') && l.includes('backups-offsite')) || '';
  t('pre-commit pattern names the store', line.includes('\\.portrox'));
  const tracked = spawnSync('git', ['ls-files', '.portrox'], { encoding: 'utf8' }).stdout.trim();
  t('nothing in the store is tracked', tracked === '');
  const hist = spawnSync('git', ['log', '--all', '--name-only', '--pretty=format:'], { encoding: 'utf8' }).stdout;
  t('nothing from the store is in history', !/^\.portrox\//m.test(hist));
  const gl = readFileSync('.gitleaks.toml', 'utf8');
  t('no PATH allowlist for the store - it would blind the scanner', !gl.includes(".portrox/'''"));
  // OWNER-FACING TEXT must name the real path. The Studio told the owner the
  // backup key was at ~/.portrox/backup-key.json long after that tree was removed.
  // If the machine dies and they look there, they find nothing.
  const ui = readFileSync('packages/cli/studio-ui.mjs', 'utf8');
  t('the Studio never names the removed ~/.portrox path', !ui.includes('~/.portrox'));
}

console.log('\n-- no patch debris is tracked --');
const ls = spawnSync('git', ['ls-files'], { encoding: 'utf8' });
const tracked = String(ls.stdout || '').split('\n').filter(Boolean);
const debris = tracked.filter(f => /\.bak(\.|$)/.test(f));
debris.length ? fail('tracked patch debris: ' + debris.join(', ')) : ok('no .bak file is tracked (' + tracked.length + ' files examined)');

let loose = 0, bytes = 0;
const count = d => {
  for (const n of readdirSync(d)) {
    if (n === 'node_modules' || n === '.git') continue;
    const p = join(d, n);
    let st; try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) count(p);
    else if (/\.bak(\.|$)/.test(n)) { loose++; bytes += st.size; }
  }
};
count('.');
if (loose) {
  note(loose + ' untracked .bak file(s), ' + (bytes / 1024).toFixed(0) + ' KB - gitignored but SCANNED by gitleaks.');
  note('Remove them (find -delete enables -depth, which makes -prune a no-op, so list first):');
  note('  find . -type d -name node_modules -prune -o -type f -name "*.bak*" -print > /tmp/baklist.txt');
  note('  xargs -r rm -f < /tmp/baklist.txt');
} else ok('no loose patch debris in the working tree');

console.log(bad === 0 ? '\nHYGIENE OK' : '\nHYGIENE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
