/**
 * Which models the key can actually USE, not just which it can list.
 *
 * A provider's /models endpoint lists everything the catalogue advertises. Many
 * ids are not entitled for a given key, are retired, or need another route.
 * LISTING IS NOT AVAILABILITY. Each id is probed with a 1-token completion and
 * the verdict recorded, so the UI can offer "All models" and "Working" separately.
 *
 * DECOUPLED: the caller supplies {base, key}. This module never reads the provider
 * store, so it is provable against a local fake provider with no live key.
 *
 * THE KEY IS NEVER WRITTEN. Only sha256(base + "\n" + key) truncated. Providers
 * sometimes ECHO the Authorization header in an error body, so every stored error
 * string is scrubbed of the key first - a fingerprint alone is not enough.
 *
 * handle.listed resolves when the CATALOGUE is known, before probing finishes.
 * That is the moment the All select can fill. It is a promise rather than a poll
 * so the property is OBSERVABLE - polling for it would be a race, and this session
 * has removed enough of those.
 *
 * SEVEN DEFECTS fixed, all found by reading:
 *  1. A failed listing set done=true, claiming completion having learned nothing.
 *  2. `all` was the PROBED subset, so All stayed incomplete for the whole scan.
 *  3. Provider error text was stored verbatim and could carry the key.
 *  4. readScan's result was used unvalidated; a truncated file threw.
 *  5. existsSync was imported and never used.
 *  6. A RESUMED scan blanked the catalogue until listing landed, so the All select
 *     emptied mid-scan. The previous catalogue is now kept for the same provider.
 *  7. "all is complete before probing finishes" was asserted at tick zero, before
 *     listing was even sent - impossible. handle.listed makes it measurable.
 *
 * An hour is fine because NOTHING WAITS: verdicts land incrementally, the UI reads
 * the file. Resumable, cancellable, bounded concurrency.
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { pxHome } from '../core/paths.mjs';

export const SCAN_FILE = 'ai-models.json';
export const fp = (base, key) => createHash('sha256').update(String(base) + '\n' + String(key)).digest('hex').slice(0, 12);
export const scanPath = () => join(pxHome(), SCAN_FILE);

/** ONE choke point for shape. A truncated or hand-edited file is treated as absent. */
export function readScan() {
  let s;
  try { s = JSON.parse(readFileSync(scanPath(), 'utf8')); } catch { return null; }
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  if (!Array.isArray(s.models)) return null;
  // ELEMENTS, not just the array. summary() reads m.id unguarded, so a hand-edited
  // [null] passed this check and THREW there - while the comment promised "treated
  // as absent". Validate what the consumers actually dereference.
  if (s.models.some(m => !m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id)) return null;
  if (!Array.isArray(s.catalogue)) s.catalogue = s.models.map(m => m.id);
  else if (s.catalogue.some(id => typeof id !== 'string' || !id)) return null;
  return s;
}
function writeScan(s) {
  const p = scanPath();
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  const tmp = p + '.tmp';
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, p);
}
/** A provider may echo the key in an error body. Never let it reach the disk. */
const scrub = (text, key) => {
  let out = String(text == null ? '' : text);
  const k = String(key || '');
  if (k.length >= 6) out = out.split(k).join('[redacted]');
  return out.slice(0, 200);
};

/** The catalogue. Listing is NOT availability - that is what probing is for. */
export async function listAll(base, key, { timeoutMs = 20000 } = {}) {
  const r = await fetch(String(base).replace(/\/$/, '') + '/models', {
    headers: { Authorization: 'Bearer ' + key },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!r.ok) throw new Error('models list refused: HTTP ' + r.status);
  const j = await r.json();
  const rows = Array.isArray(j) ? j : (Array.isArray(j.data) ? j.data : []);
  const ids = [...new Set(rows.map(x => String((x && x.id) || x || '')).filter(Boolean))];
  ids.sort();
  return ids;
}

/** ONE token. A refusal is a verdict; only a THROWN fetch is transport. */
export async function probeOne(base, key, id, { timeoutMs = 30000 } = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(String(base).replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: id, messages: [{ role: 'user', content: 'hi' }], max_tokens: 1, stream: false }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const ms = Date.now() - t0;
    if (r.ok) return { id, ok: true, ms, error: '' };
    let detail = '';
    try { const j = await r.json(); detail = String((j.error && (j.error.message || j.error.code)) || j.message || ''); } catch {}
    return { id, ok: false, ms, error: scrub('HTTP ' + r.status + (detail ? ' ' + detail : ''), key) };
  } catch (e) {
    return { id, ok: false, ms: Date.now() - t0, error: scrub('transport: ' + String(e && e.message || e), key), transport: true };
  }
}

/**
 * Non-blocking. Returns a handle immediately.
 *   handle.listed   -> resolves with the catalogue ids, rejects if listing failed
 *   handle.finished -> resolves with the final state, never rejects
 *   handle.cancel() -> stops dispatching new probes
 */
let live = null;
/** True while a scan is dispatching. The route needs it to render progress. */
// WORKERS IN FLIGHT, not "not cancelled". cancel() flips state.cancelled at
// once, but a worker already awaiting a probe still writes the file when it
// resolves. Freeing the slot then let a NEW scan start and the old worker
// overwrite it - the very race single-flight exists to stop. live is cleared
// only AFTER Promise.all(workers), so live !== null IS the drain barrier.
export const scanning = () => live !== null;
/** The running scan's completion, or an already-settled promise. Awaitable, not polled. */
export const scanFinished = () => (live ? live.finished : Promise.resolve(null));

export function startScan({ base, key, concurrency = 4, resume = true, force = [] }) {
  // ONE scan at a time. Two live scans hold SEPARATE state objects and both
  // write the same file: last writer wins, verdicts vanish, done flips falsely.
  // A route makes this NORMAL - Rescan twice, or auto-start while one runs.
  // Join the running scan and SAY it joined; cancel() first to restart.
  if (scanning()) { live.joined = true; return live; }
  const provider = fp(base, key);
  const prev = readScan();
  const same = !!(prev && prev.provider === provider);
  const keep = resume && same ? prev.models.filter(m => m && m.id && !force.includes(m.id)) : [];
  const state = {
    provider, base: String(base),
    started: (same && prev.started) || new Date().toISOString(),
    updated: new Date().toISOString(),
    done: false, cancelled: false, error: '',
    // KEEP the previous catalogue for the same provider. Blanking it emptied the
    // All select for the whole listing round trip, mid-scan.
    catalogue: (same && Array.isArray(prev.catalogue)) ? prev.catalogue.slice() : [],
    total: (same && prev.total) || 0,
    models: keep.slice()
  };
  let resolveListed, rejectListed;
  const listed = new Promise((res, rej) => { resolveListed = res; rejectListed = rej; });
  listed.catch(() => {});   // a caller that ignores it must not crash the daemon
  const handle = { state, joined: false, listed, cancel() { state.cancelled = true; }, finished: null };
  writeScan(state);
  live = handle;

  handle.finished = (async () => {
    let ids;
    try { ids = await listAll(base, key); }
    catch (e) {
      // NOT done. A failed listing learned nothing; claiming completion would
      // read as "this key has no models".
      state.done = false;
      state.error = scrub(e.message || e, key);
      state.updated = new Date().toISOString();
      writeScan(state);
      rejectListed(e);
      if (live === handle) live = null;
      return state;
    }
    state.catalogue = ids.slice();
    state.total = ids.length;
    // Drop verdicts for ids the catalogue no longer advertises.
    state.models = state.models.filter(m => ids.includes(m.id));
    const have = new Set(state.models.map(m => m.id));
    const todo = ids.filter(id => !have.has(id));
    writeScan(state);
    resolveListed(ids.slice());

    let next = 0;
    const worker = async () => {
      while (next < todo.length && !state.cancelled) {
        const id = todo[next++];
        const v = await probeOne(base, key, id);
        state.models.push(v);
        state.models.sort((a, b) => a.id.localeCompare(b.id));
        state.updated = new Date().toISOString();
        writeScan(state);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(8, concurrency)) }, worker));
    state.done = !state.cancelled && state.models.length >= ids.length;
    state.updated = new Date().toISOString();
    writeScan(state);
    if (live === handle) live = null;
    return state;
  })().catch(e => {
    // A THIRD exit. writeScan can throw - ENOSPC, EACCES, EROFS. Without this the
    // slot locked FOREVER and `finished` rejected, contradicting the documented
    // "never rejects". Record the fault, reject listed if it is still pending,
    // free the slot, resolve.
    state.error = scrub(e && e.message || e, key);
    state.done = false;
    state.updated = new Date().toISOString();
    try { writeScan(state); } catch {}
    try { rejectListed(e); } catch {}
    if (live === handle) live = null;
    return state;
  });
  return handle;
}

/** What the UI needs. `all` is the CATALOGUE, not the probed subset. Never the key. */
export function summary() {
  const s = readScan();
  if (!s) return { provider: '', base: '', all: [], working: [], failed: [], pending: [], done: false, cancelled: false, error: '', total: 0, probed: 0 };
  const probed = new Set(s.models.map(m => m.id));
  return {
    provider: s.provider, base: s.base, started: s.started, updated: s.updated,
    done: !!s.done, cancelled: !!s.cancelled, error: s.error || '',
    total: s.total || s.catalogue.length, probed: s.models.length,
    all: s.catalogue.slice().sort(),
    working: s.models.filter(m => m.ok).map(m => m.id).sort(),
    failed: s.models.filter(m => !m.ok).map(m => ({ id: m.id, error: m.error })),
    pending: s.catalogue.filter(id => !probed.has(id)).sort()
  };
}
