/**
 * The acceptance ledger must be internally consistent.
 *
 *   node scripts/verify-acceptance.mjs
 *
 * WHY THIS EXISTS: a section-tick helper once flipped 19 Studio boxes and wrote a
 * sign-off with no browser opened and 30 required boxes still open. The ledger is
 * the only artefact that says "a human looked at this", so a false entry disarms
 * the last gate.
 *
 * CORRECTED: the signed commit used to be compared for EQUALITY with HEAD. Every
 * release moves HEAD, so every release invalidated the signature and demanded a
 * re-sign ceremony. Acceptance attests that a human checked the PRODUCT, not that
 * a particular commit exists. A commit touching a gate script does not invalidate
 * a hand-performed booking test; a commit touching the renderer does.
 *
 * So the rule is now: the signed commit must be an ANCESTOR of HEAD, and the
 * artifact-bearing paths must be UNCHANGED since it - committed and working tree,
 * because the suite runs before the commit. The derived share card is excluded:
 * make-og rewrites it every build and its freshness is gated separately.
 *
 * WHAT IT CANNOT DO: prove a human performed a check. Only consistency is
 * machine-checkable. Truth is the operator's, and this gate says so out loud.
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const F = 'docs/LAUNCH.md';
let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);
const git = a => spawnSync('git', a, { encoding: 'utf8' });

const src = readFileSync(F, 'utf8');
const lines = src.split('\n');
const open = [], done = [];
for (const l of lines) {
  const t = l.trim();
  if (t.startsWith('- [ ]')) (t.includes('OPTIONAL') ? note : open.push.bind(open))(t.slice(5).trim());
  else if (t.startsWith('- [x]')) done.push(t.slice(5).trim());
}
const optional = lines.filter(l => l.trim().startsWith('- [ ]') && l.includes('OPTIONAL')).length;
console.log('acceptance: ' + done.length + ' ticked, ' + open.length + ' required open, ' + optional + ' optional open');

// What a human actually looked at. A change here can invalidate a hand check.
const ARTIFACT = ['sites', 'templates', 'packages/core', 'packages/cli/studio-ui.mjs', 'packages/cli/studio-daemon.mjs'];
const DERIVED = /assets\/covers\/og-card\.png$/;

const m = /^Current sign-off:(.*)$/m.exec(src);
if (!m) { fail('no "Current sign-off:" line found'); }
else {
  const v = m[1].trim();
  const blank = /^_+\s+commit\s+_+\s+date\s+_+$/.test(v);
  if (blank) {
    ok('unsigned - honest state, ' + open.length + ' required check(s) still to perform');
  } else {
    const full = /^(.+?)\s+commit\s+([0-9a-f]{7,40})\s+date\s+(\d{4}-\d{2}-\d{2})$/.exec(v);
    if (!full) fail('sign-off is partially filled or malformed: "' + v + '"');
    else {
      const who = full[1].trim(), sha = full[2], date = full[3];
      if (open.length > 0) fail('SIGNED with ' + open.length + ' required box(es) still open - revoke the sign-off');
      else ok('signed with every required box ticked');

      const head = git(['rev-parse', '--short', 'HEAD']).stdout.trim();
      if (!head) fail('cannot read HEAD - is this a git checkout?');
      else if (git(['cat-file', '-e', sha + '^{commit}']).status !== 0) fail('signed commit ' + sha + ' does not exist in this repo');
      else if (git(['merge-base', '--is-ancestor', sha, 'HEAD']).status !== 0) fail('signed commit ' + sha + ' is not an ancestor of HEAD ' + head + ' - history diverged, re-run and re-sign');
      else {
        ok('signed commit ' + sha + ' is an ancestor of HEAD ' + head);
        const committed = String(git(['diff', '--name-only', sha + '..HEAD', '--', ...ARTIFACT]).stdout || '').split('\n').filter(Boolean);
        const dirty = String(git(['diff', '--name-only', 'HEAD', '--', ...ARTIFACT]).stdout || '').split('\n').filter(Boolean);
        const untracked = String(git(['ls-files', '--others', '--exclude-standard', '--', ...ARTIFACT]).stdout || '').split('\n').filter(Boolean);
        const changed = [...new Set([...committed, ...dirty, ...untracked])].filter(f => !DERIVED.test(f));
        if (changed.length) fail('the artifact changed since sign-off (' + changed.length + ' file(s)) - re-run the checks and re-sign: ' + changed.slice(0, 5).join(', '));
        else ok('the artifact is unchanged since sign-off (derived share card excluded)');
      }

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) fail('sign-off date is not a real date: ' + date);
      else if (Date.parse(date) > Date.now() + 86400000) fail('sign-off date is in the future: ' + date);
      else ok('sign-off date plausible (' + date + ', ' + who + ')');
    }
  }
}

note('this gate proves CONSISTENCY, not that a human performed the checks.');
note('section 8 (Studio rendering) can only be satisfied in a browser with the console open.');
note('a gate-only or docs-only commit does not invalidate acceptance; an artifact change does.');
console.log(bad === 0 ? '\nACCEPTANCE OK' : '\nACCEPTANCE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
