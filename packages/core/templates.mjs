/**
 * Templates are FILES, not code. That is the whole point.
 *
 *   templates/<id>.json     validated token set + type/shape/motion/layout
 *
 * A hardcoded module cannot be created by a wizard, produced from an upload,
 * edited by hand, or proposed by an agent. A file can be all four. This module
 * is the loader, validator and store that every authoring path shares.
 *
 * CONTRAST IS A GATE, NOT A SUGGESTION. A template whose body text fails WCAG AA
 * is refused. An AI or an upload can produce a beautiful, unreadable palette;
 * arithmetic catches it before a visitor does.
 *
 * NO RAW CSS. A template is data. Allowing a CSS string would allow @import to
 * an external origin, which the zero-CDN rule forbids, and expression()/url()
 * tricks the sanitiser would have to chase forever. Tokens only.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';

export const TEMPLATE_DIR = 'templates';
const HEX = /^#[0-9a-f]{6}$/;
const ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
const TOKEN_KEYS = ['bg', 'panel', 'line', 'fg', 'dim', 'acc', 'ok', 'bad', 'onAcc'];
const DEFAULT_ID = 'midnight';

export class TemplateError extends Error {
  constructor(m, code) { super(m); this.code = code || 400; }
}

/* ---------- WCAG arithmetic ---------- */
const lum = hex => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
/** Body text needs 4.5; large text and UI edges need 3. */
export function auditContrast(t) {
  const pairs = [
    ['fg', 'bg', 4.5], ['dim', 'bg', 4.5], ['acc', 'bg', 3],
    ['onAcc', 'acc', 4.5], ['fg', 'panel', 4.5], ['line', 'bg', 1.2]
  ];
  return pairs.map(([a, b, min]) => {
    const r = contrast(t[a], t[b]);
    return { pair: a + '/' + b, ratio: Number(r.toFixed(2)), min, ok: r >= min };
  });
}

/* ---------- validation ---------- */
export function validateTemplate(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new TemplateError('template must be an object');
  if (!ID.test(String(o.id || ''))) throw new TemplateError('id must be lowercase letters, digits and dashes, 2-41 chars');
  if (typeof o.label !== 'string' || o.label.trim().length < 2 || o.label.length > 60) throw new TemplateError('label must be 2-60 chars');
  const t = o.tokens;
  if (!t || typeof t !== 'object') throw new TemplateError('tokens is required');
  for (const k of TOKEN_KEYS) {
    if (!HEX.test(String(t[k] || ''))) throw new TemplateError('tokens.' + k + ' must be a 6-digit hex');
  }
  for (const k of Object.keys(t)) {
    if (!TOKEN_KEYS.includes(k)) throw new TemplateError('unknown token: ' + k);
  }
  if ('css' in o) throw new TemplateError('raw CSS is refused: a template is data, not a stylesheet');
  const fails = auditContrast(t).filter(r => !r.ok);
  if (fails.length) {
    throw new TemplateError('contrast fails: ' + fails.map(f => f.pair + ' ' + f.ratio + ' < ' + f.min).join(', '));
  }
  return true;
}

/* ---------- store ---------- */
function pathFor(id) {
  if (!ID.test(String(id || ''))) throw new TemplateError('invalid template id');
  const base = resolve(TEMPLATE_DIR);
  const p = resolve(join(base, id + '.json'));
  if (relative(base, p).startsWith('..')) throw new TemplateError('template escapes templates/');
  return p;
}

export function listTemplates() {
  if (!existsSync(TEMPLATE_DIR)) return [];
  const out = [];
  for (const f of readdirSync(TEMPLATE_DIR).filter(x => x.endsWith('.json')).sort()) {
    try {
      const o = JSON.parse(readFileSync(join(TEMPLATE_DIR, f), 'utf8'));
      validateTemplate(o);
      out.push(o);
    } catch { /* a malformed file is skipped, never silently applied */ }
  }
  return out;
}

export function readTemplate(id) {
  const p = pathFor(id);
  if (!existsSync(p)) throw new TemplateError('no such template: ' + id, 404);
  const o = JSON.parse(readFileSync(p, 'utf8'));
  validateTemplate(o);
  return o;
}

/** Atomic write. Validate first, so an invalid template never lands on disk. */
export function saveTemplate(o) {
  validateTemplate(o);
  mkdirSync(TEMPLATE_DIR, { recursive: true });
  const p = pathFor(o.id);
  const tmp = p + '.tmp';
  writeFileSync(tmp, JSON.stringify(o, null, 2) + '\n', { mode: 0o644 });
  renameSync(tmp, p);
  return o;
}

export function deleteTemplate(id, confirm) {
  if (confirm !== id) throw new TemplateError('confirmation must equal the template id', 403);
  if (id === DEFAULT_ID) throw new TemplateError('the default template cannot be deleted', 403);
  const p = pathFor(id);
  if (!existsSync(p)) throw new TemplateError('no such template: ' + id, 404);
  rmSync(p);
  return { deleted: id };
}

export function isTemplate(id) {
  try { return existsSync(pathFor(id)); } catch { return false; }
}

/** CSS custom properties for a site. Explicit theme overrides still win. */
export function tokensFor(cfg) {
  const th = (cfg && cfg.theme) || {};
  let base = null;
  try { base = readTemplate(isTemplate(th.template) ? th.template : DEFAULT_ID).tokens; }
  catch { base = SEED[DEFAULT_ID].tokens; }
  const pick = (o, f) => (HEX.test(String(o || '')) ? o : f);
  return {
    bg: pick(th.bg, base.bg), panel: pick(th.panel, base.panel), line: pick(th.line, base.line),
    fg: pick(th.fg, base.fg), dim: pick(th.dim, base.dim), acc: pick(th.accent, base.acc),
    ok: pick(th.ok, base.ok), bad: pick(th.bad, base.bad), 'on-acc': pick(th.onAcc, base.onAcc)
  };
}

export function catalogue() {
  return listTemplates().map(o => ({
    id: o.id, label: o.label, default: o.id === DEFAULT_ID,
    light: contrast(o.tokens.bg, '#ffffff') < 1.6
  }));
}

/* ---------- seeds: written once, then they are ordinary editable files ---------- */
const mk = (id, label, t) => ({ id, label, version: 1, tokens: t });
export const SEED = {
  midnight: mk('midnight', 'Midnight Cyan', { bg: '#020617', panel: '#0f172a', line: '#1e293b', fg: '#e2e8f0', dim: '#94a3b8', acc: '#22d3ee', ok: '#4ade80', bad: '#f87171', onAcc: '#04222b' }),
  slate: mk('slate', 'Slate Amber', { bg: '#0b1120', panel: '#151d2e', line: '#26324a', fg: '#e6ecf5', dim: '#9aa8bd', acc: '#f59e0b', ok: '#34d399', bad: '#fb7185', onAcc: '#1a1204' }),
  forest: mk('forest', 'Forest Lime', { bg: '#04140f', panel: '#0b2019', line: '#173428', fg: '#e3f2ea', dim: '#93b3a5', acc: '#a3e635', ok: '#4ade80', bad: '#fca5a5', onAcc: '#0c1a06' }),
  paper: mk('paper', 'Paper Ink', { bg: '#f8fafc', panel: '#ffffff', line: '#cbd5e1', fg: '#0f172a', dim: '#475569', acc: '#0e7490', ok: '#15803d', bad: '#b91c1c', onAcc: '#ffffff' })
};

export function ensureSeeds() {
  mkdirSync(TEMPLATE_DIR, { recursive: true });
  const written = [];
  for (const o of Object.values(SEED)) {
    if (!existsSync(pathFor(o.id))) { saveTemplate(o); written.push(o.id); }
  }
  return written;
}
