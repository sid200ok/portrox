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
 * TWO CORRECTIONS, both mine:
 *  1. Comparing the signed commit for EQUALITY with HEAD demanded a re-sign after
 *     every release. Ceremony, not a control.
 *  2. Replacing that with an ancestor-plus-working-tree-diff DEADLOCKED: any
 *     artifact edit was dirty, re-signing at HEAD stayed dirty, and committing
 *     required release.sh which required this gate. Nothing with an artifact
 *     change could ship. My probe passed only because it RESTORED the file - it
 *     never ran the real workflow.
 *
 * WHAT A HUMAN CHECKED IS THE ARTIFACT CONTENT, not a commit id. So the sign-off
 * records a DIGEST of the artifact bytes. It is stable across a commit and moves
 * only when the bytes move. Edit, re-attest, sign, release - no manual commit, no
 * deadlock. The commit id stays as provenance.
 *
 * The derived share card is excluded: make-og rewrites it every build and its
 * freshness is gated separately.
 *
 * WHAT IT CANNOT DO: prove a human performed a check. Only consistency is
 * machine-checkable. Truth is the operator's, and this gate says so out loud.
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { artifactDigest } from './artifact-digest.mjs';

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

const m = /^Current sign-off:(.*)$/m.exec(src);
if (!m) { fail('no "Current sign-off:" line found'); }
else {
  const v = m[1].trim();
  if (/^_+\s+commit\s+_+/.test(v)) {
    ok('unsigned - honest state, ' + open.length + ' required check(s) still to perform');
  } else {
    const full = /^(.+?)\s+commit\s+([0-9a-f]{7,40})\s+artifact\s+([0-9a-f]{16})\s+date\s+(\d{4}-\d{2}-\d{2})$/.exec(v);
    const legacy = /^(.+?)\s+commit\s+([0-9a-f]{7,40})\s+date\s+(\d{4}-\d{2}-\d{2})$/.exec(v);
    if (!full && !legacy) fail('sign-off is partially filled or malformed: "' + v + '"');
    else if (!full) fail('sign-off predates the artifact digest - re-run the checks and re-sign to record what was checked');
    else {
      const who = full[1].trim(), sha = full[2], digest = full[3], date = full[4];
      if (open.length > 0) fail('SIGNED with ' + open.length + ' required box(es) still open - revoke the sign-off');
      else ok('signed with every required box ticked');

      if (git(['cat-file', '-e', sha + '^{commit}']).status !== 0) fail('signed commit ' + sha + ' does not exist in this repo');
      else ok('signed commit ' + sha + ' exists (provenance)');

      const now = artifactDigest();
      if (now !== digest) fail('the artifact changed since sign-off: signed ' + digest + ', now ' + now + ' - re-run the checks and re-sign');
      else ok('the artifact is byte-identical to what was signed (' + digest + ')');

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) fail('sign-off date is not a real date: ' + date);
      else if (Date.parse(date) > Date.now() + 86400000) fail('sign-off date is in the future: ' + date);
      else ok('sign-off date plausible (' + date + ', ' + who + ')');
    }
  }
}

note('this gate proves CONSISTENCY, not that a human performed a check.');
note('section 8 (Studio rendering) can only be satisfied in a browser with the console open.');
note('the digest is stable across a commit, so a release does not invalidate acceptance.');
console.log(bad === 0 ? '\nACCEPTANCE OK' : '\nACCEPTANCE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
