/**
 * Turn the booking acceptance boxes into exact values and expected sentences.
 *
 *   node scripts/accept-guide.mjs [--site <id>]
 *
 * WHY: section 3 says "try a time outside the window on a working day" and leaves
 * you to work out which time that is. The rules are in data/availability.json, so
 * the instants can be DERIVED rather than guessed - the same lesson the
 * before-window probe taught. This prints the datetime-local value to paste and
 * the sentence the page should show, read from the shipped forms.js so the
 * expectation cannot drift from what visitors actually see.
 *
 * It writes nothing and books nothing. It opens the book page and prints a plan.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as AV from '../packages/core/availability.mjs';

const si = process.argv.indexOf('--site');
const sites = existsSync('sites') ? readdirSync('sites').filter(d => existsSync(join('sites', d, 'site.json'))) : [];
if (!sites.length) { console.log('FAIL no sites'); process.exit(1); }
const ID = si > -1 ? process.argv[si + 1] : sites[0];
if (!sites.includes(ID)) { console.log('FAIL unknown site: ' + ID); process.exit(1); }

const rules = AV.loadRules(ID);
const local = iso => AV.slotText(iso, rules).slice(0, 16).replace(' ', 'T');
const shown = iso => AV.slotText(iso, rules);

// The visitor sentences come from the SHIPPED mapper, not from my memory.
const forms = readFileSync('packages/core/forms.js', 'utf8');
const say = code => {
  const m = new RegExp(code + "\\s*:\\s*'((?:[^'\\\\]|\\\\.)*)'").exec(forms);
  return m ? m[1] : '(no sentence mapped for ' + code + ' - that is itself a defect)';
};

const anchor = AV.nextValidSlot(rules, { daysAhead: 21 });
const sunday = AV.sundayThreeAm(rules);
// Derive a working-day instant BEFORE the earliest window, do not assume -1h.
const dow = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const beforeWindow = (() => {
  for (let k = 1; k <= 1440; k++) {
    const iso = new Date(Date.parse(anchor) - k * 60000).toISOString();
    const t = AV.slotText(iso, rules);
    const d = dow[new Date(t.slice(0, 10) + 'T00:00:00Z').getUTCDay()];
    const starts = rules.weekly.filter(r => String(r.day).slice(0, 3).toLowerCase() === d).map(r => String(r.from));
    if (starts.length && t.slice(11, 16) < starts.sort()[0]) return iso;
  }
  return null;
})();
const offGrid = new Date(Date.parse(anchor) + 7 * 60000).toISOString();

console.log('site      : ' + ID);
console.log('rules     : ' + rules.weekly.map(r => r.day + ' ' + r.from + '-' + r.to).join(', '));
console.log('timezone  : ' + rules.timezone + '   duration: ' + rules.duration_minutes + ' min');
console.log('\nPaste these into the booking form, one at a time. Expect exactly the sentence shown.\n');

const row = (n, label, iso, outcome, code) => {
  console.log(n + '. ' + label);
  console.log('   type    : ' + local(iso));
  console.log('   which is: ' + shown(iso));
  console.log('   expect  : ' + outcome);
  if (code) console.log('   sentence: ' + say(code));
  console.log('');
};

row(1, 'A VALID future slot - this one SUCCEEDS. Use your own name and email.', anchor, 'accepted, status confirmed', null);
row(2, 'The SAME slot again, in a second tab - REFUSED, no row written.', anchor, 'refused', 'slot_taken');
row(3, 'Sunday 03:00 - outside every window.', sunday, 'refused', 'outside_availability');
if (beforeWindow) row(4, 'A working day, BEFORE the window opens.', beforeWindow, 'refused', 'outside_availability');
row(5, 'Seven minutes past the grid - off-grid.', offGrid, 'refused', 'off_grid');

console.log('Then: Studio -> Inbox. The booking from step 1 appears as a BOOKING and the');
console.log('time shown is ' + rules.timezone + ', not UTC and not your browser zone.');
console.log('\nWhen all of the above matched, record it:');
console.log('  node scripts/accept.mjs --section 3 --i-did-it');
console.log('\nThis tool derived the instants and read the sentences. It cannot verify you looked.');

const url = 'https://' + ID + '/book.html';
const wsl = existsSync('/proc/version') && /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
const target = wsl ? url : url;
const r = wsl ? spawnSync('cmd.exe', ['/c', 'start', '', target], { encoding: 'utf8' })
              : spawnSync('xdg-open', [target], { encoding: 'utf8' });
console.log(r.status === 0 ? '\nopened ' + url : '\nopen ' + url + ' yourself');
process.exit(0);
