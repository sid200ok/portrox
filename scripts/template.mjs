/**
 * Switch a site's template. Validated, atomic, rebuilds.
 *
 *   node scripts/template.mjs list
 *   node scripts/template.mjs show <id>
 *   node scripts/template.mjs apply <id> [--site <site>]
 *   node scripts/template.mjs revert [--site <site>]
 *
 * WHY A CLI FIRST: the resolver, the file store and the identity gate are done,
 * but the only way to choose a template was hand-editing site.json. That is not
 * a switcher. This makes the choice real today, through the same validated store
 * the Studio picker will use - no second code path, no unread anchors.
 *
 * apply writes theme.template atomically and rebuilds, so dist and the share card
 * are never left behind. revert removes the choice and restores legacy behaviour.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as T from '../packages/core/templates.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0] || 'list';
const si = argv.indexOf('--site');
const die = m => { console.log('FAIL ' + m); process.exit(1); };

T.ensureSeeds();
const sites = existsSync('sites') ? readdirSync('sites').filter(d => existsSync(join('sites', d, 'site.json'))) : [];
if (!sites.length) die('no sites');
const site = si > -1 ? argv[si + 1] : sites[0];
if (!sites.includes(site)) die('unknown site: ' + site);
const cfgPath = join('sites', site, 'site.json');
const readCfg = () => JSON.parse(readFileSync(cfgPath, 'utf8'));

function writeCfg(cfg) {
  const tmp = cfgPath + '.tmp';
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n');
  renameSync(tmp, cfgPath);
}

if (cmd === 'list') {
  const cfg = readCfg();
  const current = T.resolveTokens(cfg).template;
  console.log('site: ' + site);
  for (const c of T.catalogue()) {
    const t = T.readTemplate(c.id);
    const a = T.auditContrast(t.tokens);
    // Report the worst TEXT ratio. A hairline border at 1.4 is not what a
    // human is judging when they ask whether a palette is readable.
    const text = a.filter(r => r.min >= 4.5);
    const worst = text.reduce((m, r) => (r.ratio < m.ratio ? r : m), text[0]);
    const edge = a.filter(r => r.min < 4.5).reduce((m, r) => (r.ratio < m.ratio ? r : m), a[0]);
    console.log((c.id === current ? ' * ' : '   ') + c.id.padEnd(10) + ' ' + c.label.padEnd(16)
      + ' bg ' + t.tokens.bg + '  acc ' + t.tokens.acc
      + '  text ' + worst.ratio + ' (' + worst.pair + ')  edge ' + edge.ratio
      + (c.light ? '  [light]' : ''));
  }
  console.log('\ncurrent: ' + current + (cfg.theme && cfg.theme.template ? '' : '  (no explicit choice; legacy theme fields apply)'));
  process.exit(0);
}

if (cmd === 'show') {
  const id = argv[1];
  if (!id) die('usage: show <id>');
  let t;
  try { t = T.readTemplate(id); } catch (e) { die(e.message); }
  console.log(t.id + ' - ' + t.label);
  console.log(JSON.stringify(t.tokens, null, 2));
  for (const r of T.auditContrast(t.tokens)) {
    console.log((r.ok ? 'OK   ' : 'FAIL ') + r.pair + ' ' + r.ratio + ' (min ' + r.min + ')');
  }
  process.exit(0);
}

if (cmd === 'apply' || cmd === 'revert') {
  const cfg = readCfg();
  const before = T.resolveTokens(cfg);
  if (cmd === 'apply') {
    const id = argv[1];
    if (!id) die('usage: apply <id> [--site <site>]');
    if (!T.isTemplate(id)) die('no such template: ' + id + '. Run: node scripts/template.mjs list');
    const fails = T.resolvedAudit({ theme: { ...(cfg.theme || {}), template: id } }).filter(r => !r.ok);
    if (fails.length) die('resolved contrast would fail: ' + JSON.stringify(fails));
    cfg.theme = { ...(cfg.theme || {}), template: id };
  } else {
    if (!cfg.theme || cfg.theme.template === undefined) { console.log('no template choice to revert'); process.exit(0); }
    const th = { ...cfg.theme }; delete th.template; cfg.theme = th;
  }
  writeCfg(cfg);
  const after = T.resolveTokens(readCfg());
  console.log('site      : ' + site);
  console.log('template  : ' + before.template + ' -> ' + after.template);
  console.log('bg / fg   : ' + after.tokens.bg + ' / ' + after.tokens.fg);
  console.log('acc       : ' + after.tokens.acc);
  if (after.superseded && after.superseded.length) console.log('superseded legacy fields: ' + after.superseded.join(', '));
  const fails = after.audit.filter(r => !r.ok);
  if (fails.length) die('resolved contrast fails after write: ' + JSON.stringify(fails));
  console.log('contrast  : all pass');
  const b = spawnSync(process.execPath, [join('packages', 'cli', 'portrox.mjs'), 'build', site], { encoding: 'utf8' });
  console.log(String(b.stdout || '').trim().split('\n').slice(-3).join('\n'));
  if (b.status !== 0) die('rebuild failed: ' + String(b.stderr || '').slice(0, 200));
  console.log('\nAPPLIED. Publish when ready: bash scripts/release.sh "..."');
  process.exit(0);
}

die('unknown command: ' + cmd + '. Use list | show | apply | revert');
