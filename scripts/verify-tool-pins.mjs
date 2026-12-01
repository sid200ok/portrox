/**
 * Local and CI must run the SAME tools. Both directions.
 *
 *   node scripts/verify-tool-pins.mjs
 *
 * WHY: CI failed because an unauthenticated api.github.com call to resolve
 * "latest" hit the 60/hour shared-runner rate limit and returned 403. The fix
 * pinned the scanner from the local binary and made CI assert installed==pinned.
 * That closed one direction only - nothing asserted local==pinned, so a local
 * upgrade without regenerating the pin would leave CI on an older scanner.
 *
 * CORRECTION, mine, and the eighth of its kind: the first version scanned the
 * RAW workflow text for /api\.github\.com/ and matched the COMMENT that explains
 * why the workflow does not call it. A substring denylist cannot tell code from
 * prose. Two turns after recording that exact rule, I broke it again.
 *
 * So: comment lines are stripped before any negative scan, AND the positive
 * executable shape is asserted - the pinned release-download URL and the literal
 * installed==pinned comparison. Rewording the comment would hide the symptom.
 */
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const note = m => console.log('NOTE ' + m);
const clean = s => String(s || '').replace(/\s/g, '');
// A line whose first non-space character is '#' is a YAML or shell comment.
// A '#' inside a quoted string on a code line is not line-leading and survives.
const codeOnly = s => String(s).split('\n').filter(l => !/^\s*#/.test(l)).join('\n');

console.log('-- gitleaks: local binary vs committed pin --');
if (!existsSync('.gitleaks-version')) fail('.gitleaks-version is missing - CI cannot pin');
else {
  const pin = clean(readFileSync('.gitleaks-version', 'utf8'));
  /^[0-9]+\.[0-9]+\.[0-9]+$/.test(pin)
    ? ok('.gitleaks-version is a version: ' + pin)
    : fail('.gitleaks-version is not a bare version: "' + pin + '"');
  const r = spawnSync('gitleaks', ['version'], { encoding: 'utf8' });
  if (r.status !== 0) fail('gitleaks not runnable locally: ' + String(r.stderr || '').trim().slice(0, 120));
  else {
    const got = clean(r.stdout);
    got === pin
      ? ok('local gitleaks ' + got + ' == committed pin (no drift)')
      : fail('DRIFT: local gitleaks ' + got + ' != pin ' + pin + '. Regenerate the pin from the local binary.');
  }
}

console.log('\n-- node: .nvmrc vs running process vs workflow --');
const nvmrc = existsSync('.nvmrc') ? clean(readFileSync('.nvmrc', 'utf8')) : '';
const running = process.versions.node;
if (!nvmrc) fail('.nvmrc is missing');
else {
  nvmrc.split('.')[0] === running.split('.')[0]
    ? ok('.nvmrc ' + nvmrc + ' matches running node ' + running + ' (major)')
    : fail('.nvmrc ' + nvmrc + ' but running node ' + running);
}

console.log('\n-- workflow: positive shape first, then comment-free negatives --');
const wfPath = '.github/workflows/security.yml';
if (!existsSync(wfPath)) fail(wfPath + ' is missing');
else {
  const raw = readFileSync(wfPath, 'utf8');
  const code = codeOnly(raw);

  const m = /node-version:\s*'?([0-9][0-9.]*)'?/.exec(code);
  m && nvmrc && m[1].split('.')[0] === nvmrc.split('.')[0]
    ? ok('workflow node-version ' + m[1] + ' matches .nvmrc ' + nvmrc)
    : fail('workflow node-version ' + (m ? m[1] : '(none)') + ' does not match .nvmrc ' + nvmrc);

  code.includes('.gitleaks-version')
    ? ok('workflow reads the pin file')
    : fail('workflow does not read .gitleaks-version');

  // POSITIVE: the exact pinned release-download URL shape.
  /github\.com\/gitleaks\/gitleaks\/releases\/download\/v\$\{V\}/.test(code)
    ? ok('downloads releases/download/v${V} - a pinned plain download, no API')
    : fail('the pinned release-download URL shape is absent');

  // POSITIVE: the parity assertion must exist in the workflow itself.
  code.includes('[ "$GOT" = "$V" ]')
    ? ok('workflow asserts installed == pinned')
    : fail('workflow does not assert installed == pinned');

  // NEGATIVE, on comment-free text only.
  /api\.github\.com/.test(code)
    ? fail('workflow CODE calls api.github.com - shared-runner 403 risk')
    : ok('no api.github.com call in executable lines');
  /releases\/latest/.test(code)
    ? fail('workflow CODE resolves "latest" at run time')
    : ok('no "latest" resolution in executable lines');
  note('negative scans run on comment-stripped text; a comment may name a forbidden');
  note('host precisely to explain why it is not used.');
}

note('this gate proves tool PARITY. It does not prove the scan finds anything -');
note('the positive control in the workflow and audit-secrets.sh does that.');
console.log(bad === 0 ? '\nTOOL PINS OK' : '\nTOOL PINS BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
