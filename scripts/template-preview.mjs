/**
 * See every template rendered, side by side, with real typography.
 *
 *   node scripts/template-preview.mjs            # write a contact sheet and open it
 *   node scripts/template-preview.mjs --no-open
 *
 * WHY A CONTACT SHEET: a hex list is not a design. The question "is this palette
 * right?" is answered by looking at a heading, body text, muted text, a button
 * and a badge rendered in it - next to the alternatives. Swatches alone hide the
 * failure that matters, which is text you cannot read.
 *
 * It uses the REAL shipped stylesheet, not a mock, so what you see is what the
 * site renders. Each card scopes the template's tokens on a wrapper; the CSS
 * consumes var() so it inherits. No server, no network, no dependency.
 *
 * The sheet is written to the OS temp dir and never into the repo or dist.
 */
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import * as T from '../packages/core/templates.mjs';
import { pxHome, pxTmp } from '../packages/core/paths.mjs';

// Portrox scratch must never land in another project's tree. os.PORTROX_TMP_BASE
// honours TMPDIR, which a different project's environment may set to its own
// working directory. Prefer a Portrox-owned base, and create it 0700.
const PORTROX_TMP_BASE = pxTmp();
mkdirSync(PORTROX_TMP_BASE, { recursive: true, mode: 0o700 });


const OPEN = !process.argv.includes('--no-open');
T.ensureSeeds();
const cat = T.catalogue();
if (!cat.length) { console.log('FAIL no templates'); process.exit(1); }
const cssPath = 'packages/core/portrox.css';
if (!existsSync(cssPath)) { console.log('FAIL stylesheet not found: ' + cssPath); process.exit(1); }
const css = readFileSync(cssPath, 'utf8');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const cards = cat.map(c => {
  const t = T.readTemplate(c.id);
  const vars = Object.entries(T.tokensFor({ theme: { template: c.id } }))
    .map(([k, v]) => '--' + k + ':' + v).join(';');
  const audit = T.auditContrast(t.tokens);
  const text = audit.filter(r => r.min >= 4.5);
  const worst = text.reduce((m, r) => (r.ratio < m.ratio ? r : m), text[0]);
  const rows = audit.map(r =>
    '<tr><td>' + esc(r.pair) + '</td><td>' + r.ratio + '</td><td>' + r.min + '</td><td>'
    + (r.ok ? '<span style="color:var(--ok)">pass</span>' : '<span style="color:var(--bad)">FAIL</span>') + '</td></tr>').join('');
  const swatches = Object.entries(t.tokens).map(([k, v]) =>
    '<div style="display:flex;align-items:center;gap:8px;font-size:12px">'
    + '<span style="width:22px;height:22px;border-radius:5px;background:' + v + ';border:1px solid var(--line)"></span>'
    + '<code>' + esc(k) + '</code> <code>' + esc(v) + '</code></div>').join('');
  return '<section style="' + vars + ';background:var(--bg);color:var(--fg);padding:26px;border-radius:14px;border:1px solid var(--line)">'
    + '<div class="pill"><i></i>' + esc(c.label) + (c.light ? ' · light' : ' · dark') + '</div>'
    + '<h1 style="margin:14px 0 6px">Siddhant Kumar</h1>'
    + '<p class="lede" style="margin:0 0 14px">Full-Stack Developer and Independent Freelance Contractor.</p>'
    + '<p style="margin:0 0 10px">Body text at the default size. If you cannot read this comfortably, the palette is wrong.</p>'
    + '<p style="color:var(--dim);margin:0 0 16px">Muted text: captions, hints, secondary labels.</p>'
    + '<div class="row" style="justify-content:flex-start"><a class="btn btn-p" href="#">Primary action</a><a class="btn btn-g" href="#">Secondary</a></div>'
    + '<div class="card" style="margin-top:18px"><h3>A card surface</h3><p style="margin:0">Panel background, border, and text together.</p></div>'
    + '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:18px">' + swatches + '</div>'
    + '<p style="margin:16px 0 6px;font-size:13px;color:var(--dim)">worst text contrast <b style="color:var(--fg)">' + worst.ratio + '</b> (' + esc(worst.pair) + ')</p>'
    + '<table style="width:100%;font-size:12px;border-collapse:collapse"><thead><tr><th align="left">pair</th><th align="left">ratio</th><th align="left">min</th><th align="left"></th></tr></thead><tbody>' + rows + '</tbody></table>'
    + '<p style="margin:14px 0 0;font-size:12px;color:var(--dim)">apply: <code>node scripts/template.mjs apply ' + esc(c.id) + '</code></p>'
    + '</section>';
}).join('\n');

const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Portrox templates</title>'
  + '<style>' + css + '</style>'
  + '<style>body{background:#0b0f19;color:#e6ecf5;margin:0;padding:26px;font-family:system-ui,sans-serif}'
  + '.sheet{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:20px;max-width:1500px;margin:0 auto}'
  + 'h1{font-size:30px}table td,table th{padding:3px 6px;border-bottom:1px solid var(--line)}</style>'
  + '</head><body><div style="max-width:1500px;margin:0 auto 20px">'
  + '<h1 style="margin:0 0 6px">Portrox templates</h1>'
  + '<p style="margin:0;opacity:.7">Rendered with the shipped stylesheet. ' + cat.length + ' palettes, each with its measured contrast.</p>'
  + '</div><div class="sheet">' + cards + '</div></body></html>';

// os.PORTROX_TMP_BASE honours TMPDIR, which another project's environment may point
// inside ITS working tree. A preview must land somewhere Portrox owns.
const base = join(pxHome(), 'previews');
mkdirSync(base, { recursive: true, mode: 0o700 });
const dir = mkdtempSync(join(base, 'sheet-'));
const out = join(dir, 'templates.html');
writeFileSync(out, html);
console.log('wrote ' + out);
console.log(cat.length + ' templates, real stylesheet, nothing written into the repo');
if (OPEN) {
  const wsl = existsSync('/proc/version') && /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
  // cmd.exe cannot open a POSIX path. Convert it, or the browser never opens
  // and the whole feature is invisible.
  let target = out;
  if (wsl) {
    const w = spawnSync('wslpath', ['-w', out], { encoding: 'utf8' });
    if (w.status === 0 && String(w.stdout).trim()) target = String(w.stdout).trim();
  }
  const r = wsl ? spawnSync('cmd.exe', ['/c', 'start', '', target], { encoding: 'utf8' })
                : spawnSync('xdg-open', [out], { encoding: 'utf8' });
  console.log(r.status === 0 ? 'opened in your browser' : 'open that file yourself');
}
process.exit(0);
