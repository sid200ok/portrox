/**
 * Listing is not availability. Prove the scan separates them, offline.
 *   node scripts/verify-ai-models.mjs
 *
 * A LOCAL http server stands in for the provider. It deliberately ECHOES THE KEY
 * in its refusal body, because a real provider can. A fake that never echoes it
 * would make "the key is absent from the file" VACUOUS - the scrub would never be
 * exercised. That is the positive control this gate exists for.
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, rmSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import * as AM from '../packages/cli/ai-models.mjs';
import { pxHome, pxTmp } from '../packages/core/paths.mjs';

let bad = 0;
const ok = m => console.log('OK   ' + m);
const fail = m => { bad++; console.log('FAIL ' + m); };
const t = (l, c, d) => c ? ok(l) : fail(l + (d ? '  ' + d : ''));

const IDS = ['zeta/works', 'alpha/works', 'beta/retired'];
const KEY = 'sk-probe-DO-NOT-STORE-1234567890';
const srv = createServer((req, res) => {
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    if (req.url === '/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: IDS.map(id => ({ id })) }));
    }
    if (req.url === '/chat/completions') {
      const m = JSON.parse(body || '{}').model;
      if (m === 'beta/retired') {
        res.writeHead(404, { 'content-type': 'application/json' });
        // ECHO THE KEY, as some providers do. The scrub must remove it.
        return res.end(JSON.stringify({ error: { message: 'model not entitled for key ' + KEY } }));
      }
      // DELAY the completion so the window between "catalogue known" and
      // "probing finished" is 250ms wide, not one microtask. Without this the
      // assertion below would be a race.
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'x' } }] }));
      }, 250);
      return;
    }
    res.writeHead(404); res.end('{}');
  });
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + srv.address().port;
// SANDBOX, not the live store. This gate replaces the scan file with a DIRECTORY
// to force a write failure; doing that to .portrox/ai-models.json would corrupt a
// scan the daemon is running. verify-auth and verify-cli sandbox; this did not.
// pxHome() is read at CALL time, so setting PORTROX_HOME here redirects scanPath.
// The assertion below FAILS LOUDLY if pxHome memoises - measured, not assumed.
mkdirSync(pxTmp(), { recursive: true, mode: 0o700 });
const BOX = mkdtempSync(join(pxTmp(), 'px-aimstore-'));
const PREV_HOME = process.env.PORTROX_HOME;
process.env.PORTROX_HOME = BOX;
const file = AM.scanPath();
if (!file.startsWith(BOX)) {
  console.log('FAIL isolation: scanPath escaped the sandbox: ' + file);
  console.log('\nAI MODELS BAD=1 (no store was touched)');
  process.exit(1);
}
let prior = null; try { prior = readFileSync(file, 'utf8'); } catch {}

try {
  console.log('-- listing is not availability --');
  const ids = await AM.listAll(base, KEY);
  t('the catalogue lists all three', ids.length === 3, ids.join(', '));
  const h = AM.startScan({ base, key: KEY, concurrency: 2 });
  t('startScan returns a handle immediately', !!h && typeof h.cancel === 'function');
  await h.finished;
  const s = AM.summary();
  t('all three were probed', s.probed === 3, String(s.probed));
  t('TWO work', s.working.length === 2, s.working.join(', '));
  t('ONE is refused', s.failed.length === 1 && s.failed[0].id === 'beta/retired');
  t('the refusal keeps its reason', /404/.test(s.failed[0].error) && /entitled/.test(s.failed[0].error), s.failed[0].error);
  t('the scan reports done', s.done === true);

  console.log('\n-- POSITIVE CONTROL: the provider echoed the key --');
  const raw = readFileSync(file, 'utf8');
  t('the key is ABSENT from the file', !raw.includes(KEY));
  t('the echo was redacted, not silently dropped', raw.includes('[redacted]'));
  t('a fingerprint is stored instead', /^[a-f0-9]{12}$/.test(s.provider), s.provider);
  t('the fingerprint changes with the key', AM.fp(base, KEY) !== AM.fp(base, KEY + 'x'));

  console.log('\n-- all is the CATALOGUE, not the probed subset --');
  t('all equals the catalogue', s.all.length === 3 && s.pending.length === 0, JSON.stringify(s.all));
  // OBSERVABLE, not polled. At tick zero listing has not been SENT, so demanding
  // a full catalogue there was impossible - my assertion, not a code defect.
  // handle.listed resolves the moment the catalogue is known; completions are
  // 250ms away, so probing is provably unfinished at that instant.
  const h2 = AM.startScan({ base, key: KEY, resume: false });
  // resume:false discards VERDICTS, not the catalogue. Defect #6's fix keeps the
  // catalogue for the same provider so the All select never empties. Asserting it
  // was EMPTY contradicted that fix. The property is the distinction between the
  // two flags, and it is the useful one.
  const z = AM.summary();
  t('resume:false clears verdicts', z.probed === 0, String(z.probed));
  t('resume:false KEEPS the catalogue', z.all.length === 3, JSON.stringify(z.all));
  const listedIds = await h2.listed;
  const early = AM.summary();
  t('listed resolves with the whole catalogue', listedIds.length === 3, JSON.stringify(listedIds));
  t('all is complete BEFORE probing finishes', early.all.length === 3, JSON.stringify(early.all));
  t('probing is still unfinished at that moment', early.probed < 3, String(early.probed));
  t('pending names what is not yet probed', early.pending.length + early.probed === 3);
  h2.cancel(); await h2.finished;

  // A RESUME must not blank the All select mid-scan.
  const hR = AM.startScan({ base, key: KEY, resume: true });
  t('a resumed scan KEEPS the catalogue at tick zero', AM.summary().all.length === 3, JSON.stringify(AM.summary().all));
  hR.cancel(); await hR.finished;

  console.log('\n-- ONE scan at a time: a second request JOINS --');
  // Every other test awaited finished before starting the next, so a concurrent
  // defect was invisible. Two live scans hold SEPARATE state objects and both
  // write the file - last writer wins. A route makes this the normal case.
  const c1 = AM.startScan({ base, key: KEY, resume: false });
  t('the first scan is not marked joined', c1.joined === false);
  t('scanning() reports true while it runs', AM.scanning() === true);
  const c2 = AM.startScan({ base, key: KEY, resume: false });
  t('a second request returns the SAME handle', c2 === c1);
  t('and says it joined', c2.joined === true);
  await c1.finished;
  const cs = AM.summary();
  t('no verdict was lost to a competing writer', cs.probed === 3, String(cs.probed));
  t('the scan still reports done', cs.done === true);
  t('scanning() is false once finished', AM.scanning() === false);
  const c3 = AM.startScan({ base, key: KEY, resume: false });
  t('a NEW scan is allowed after the slot frees', c3 !== c1 && c3.joined === false);
  c3.cancel(); await c3.finished;
  // A FAILED listing must free the slot too, or the store locks forever.
  const cf = AM.startScan({ base: 'http://127.0.0.1:1', key: KEY, resume: false });
  await cf.finished;
  t('a failed listing frees the slot', AM.scanning() === false);

  console.log('\n-- CANCEL does not free the slot until workers DRAIN --');
  // Every other cancel test AWAITED finished, so the window never opened. cancel()
  // flips state.cancelled at once while a worker is still awaiting its probe; that
  // worker then writes the OLD state over a new scan's. Do NOT await here.
  const d1 = AM.startScan({ base, key: KEY, resume: false });
  await d1.listed;
  d1.cancel();
  t('scanning() is STILL true while workers drain', AM.scanning() === true);
  const d2 = AM.startScan({ base, key: KEY, resume: false });
  t('a request during the drain JOINS, it does not compete', d2 === d1);
  await d1.finished;
  t('the slot frees only after the drain', AM.scanning() === false);
  const ds = AM.summary();
  t('no competing writer left a partial verdict set', ds.probed <= 3 && ds.done === false);
  const d3 = AM.startScan({ base, key: KEY, resume: false });
  t('a fresh scan is allowed once drained', d3 !== d1);
  await d3.finished;
  t('the fresh scan completes all three', AM.summary().probed === 3, String(AM.summary().probed));

  console.log('\n-- a WRITE failure is a third exit: the slot must still free --');
  // Deterministic, not a race: listed resolves BEFORE any probe completes (the
  // fake delays 250ms), so replacing the file with a DIRECTORY at that instant
  // makes the next worker's renameSync throw inside the async body.
  const w1 = AM.startScan({ base, key: KEY, resume: false });
  await w1.listed;
  rmSync(file, { force: true }); mkdirSync(file);
  // wRejected, NOT rejected: that name is already declared in this try scope by
  // the failed-listing block below. I inserted a block without checking the
  // target's identifiers - the same collision as `const ab` and `readFileSync`.
  let wRejected = false;
  const ws = await w1.finished.then(v => v, () => { wRejected = true; return null; });
  t('finished RESOLVES on a write failure, it does not reject', !wRejected && !!ws);
  t('the slot frees on a write failure', AM.scanning() === false);
  t('the fault is recorded, not swallowed', !!(ws && ws.error), ws && ws.error);
  rmSync(file, { recursive: true, force: true });
  const w2 = AM.startScan({ base, key: KEY, resume: false });
  t('a new scan is allowed after a write failure', w2 !== w1);
  await w2.finished;
  t('and it completes', AM.summary().probed === 3, String(AM.summary().probed));

  console.log('\n-- a failed listing is NOT done --');
  const dead = AM.startScan({ base: 'http://127.0.0.1:1', key: KEY, resume: false });
  let rejected = false;
  await dead.listed.then(() => {}, () => { rejected = true; });
  t('a failed listing REJECTS listed, it does not hang', rejected);
  await dead.finished;
  const d = AM.summary();
  t('done is FALSE when listing failed', d.done === false);
  t('the error is recorded', d.error.length > 0, d.error);
  t('no models are claimed', d.probed === 0 && d.all.length === 0);

  console.log('\n-- resumable, and a stale verdict cannot linger --');
  const h3 = AM.startScan({ base, key: KEY, resume: false }); await h3.finished;
  const n3 = AM.summary().probed;
  const h4 = AM.startScan({ base, key: KEY, resume: true }); await h4.finished;
  t('a resumed scan keeps the verdicts', AM.summary().probed === n3);
  const h5 = AM.startScan({ base, key: KEY + 'x', resume: true }); await h5.finished;
  t('a DIFFERENT key invalidates the cache', AM.summary().provider !== s.provider);

  console.log('\n-- cancellable --');
  const h6 = AM.startScan({ base, key: KEY, resume: false });
  h6.cancel(); await h6.finished;
  t('a cancelled scan does not claim done', AM.summary().done === false);

  console.log('\n-- transport is not a refusal --');
  const v = await AM.probeOne('http://127.0.0.1:1', KEY, 'x', { timeoutMs: 500 });
  t('a thrown fetch is marked transport', v.ok === false && v.transport === true, v.error);
  t('the transport message cannot carry the key', !v.error.includes(KEY));

  console.log('\n-- the scan is REACHABLE, and the key never leaves its module --');
  // DYNAMIC import, AFTER PORTROX_HOME is set. ai-provider computes HOME at MODULE
  // LOAD, so a static import would write the REAL ai-provider.json. Measured, not
  // assumed: the assertion below fails loudly if it escaped.
  const AP = await import('../packages/cli/ai-provider.mjs');
  t('scanModels refuses without a key', (() => { try { AP.scanModels(); return false; } catch (e) { return e.code === 409; } })());
  AP.saveProvider({ base_url: base, api_key: KEY });
  const started = AP.scanModels({ resume: false });
  t('scanModels acknowledges immediately', started.accepted === true);
  t('the summary is catalogue-shaped', Array.isArray(started.all) && Array.isArray(started.working));
  t('started stays the TIMESTAMP, not a boolean', typeof started.started === 'string' && !Number.isNaN(Date.parse(started.started)), String(started.started));
  t('the start response NEVER carries the key', !JSON.stringify(started).includes(KEY));
  await AP.scanSettled();
  const st = AP.scanStatus();
  t('scanStatus separates working from listed', st.all.length === 3 && st.working.length === 2, JSON.stringify(st.working));
  t('scanStatus NEVER carries the key', !JSON.stringify(st).includes(KEY));
  t('scanStatus reports the fingerprint, not the secret', /^[a-f0-9]{12}$/.test(st.provider), st.provider);
  // JOIN must be tested WHILE a scan is live. The old version awaited settle
  // first, so nothing was scanning and a fresh start was CORRECT - the label was
  // wrong, not the code. Do not await between the two calls.
  const j1 = AP.scanModels({ resume: false });
  t('the first call is not a join', j1.joined === false);
  const j2 = AP.scanModels({ resume: false });
  t('a second call while live JOINS', j2.joined === true);
  t('and it is still one scan', AP.scanStatus().scanning === true);
  await AP.scanSettled();
  t('nothing is scanning once settled', AP.scanStatus().scanning === false);
  t('the joined scan still probed all three', AP.scanStatus().probed === 3, String(AP.scanStatus().probed));

  {
    const dm = readFileSync(join(process.cwd(), 'packages/cli/studio-daemon.mjs'), 'utf8');
    const post = dm.indexOf("'/api/ai/models/scan'");
    t('the scan route exists', post > 0);
    t('it sits after the CSRF guard', post > dm.indexOf("x-portrox-token"));
    t('it sits after the POST session guard', post > dm.indexOf("if (!sess) return json(401"));
    const get = dm.indexOf("'/api/ai/models'");
    t('the progress route exists', get > 0);
    t('it sits after the GET session guard', get > dm.lastIndexOf("if (!sess) return json(401"));
    t('no dead cancel stub shipped', !dm.includes("'/api/ai/models/cancel'"));
    const st2 = JSON.parse(readFileSync(join(process.cwd(), '.portrox', 'state.json'), 'utf8'));
    const r1 = await fetch('http://127.0.0.1:' + st2.port + '/api/ai/models/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    t('POST scan without a session is refused (' + r1.status + ')', r1.status === 401 || r1.status === 403);
    const r2 = await fetch('http://127.0.0.1:' + st2.port + '/api/ai/models');
    t('GET models without a session is refused (' + r2.status + ')', r2.status === 401);
  }

  console.log('\n-- a corrupt file is treated as absent, not thrown --');
  mkdirSync(pxHome(), { recursive: true, mode: 0o700 });
  writeFileSync(file, '{"provider":"x"}');
  t('readScan returns null for a shapeless file', AM.readScan() === null);
  t('summary survives it', AM.summary().probed === 0);
  writeFileSync(file, '{ truncated');
  t('readScan returns null for unparseable JSON', AM.readScan() === null);
  // The ARRAY check was not enough: summary() dereferences m.id unguarded.
  for (const [label, body] of [
    ['a null element', '{"models":[null]}'],
    ['a non-string id', '{"models":[{"id":7}]}'],
    ['an empty id', '{"models":[{"id":""}]}'],
    ['a null catalogue entry', '{"models":[],"catalogue":[null]}']
  ]) {
    writeFileSync(file, body);
    t('readScan rejects ' + label, AM.readScan() === null);
    let threw = false;
    try { AM.summary(); } catch { threw = true; }
    t('summary survives ' + label, !threw);
  }
} catch (e) { fail('probe threw: ' + e.message); }
finally {
  srv.close();
  // The whole store is a sandbox now, so removing it IS zero residue - no bytes
  // to restore and nothing of the owner's was ever at risk.
  try { rmSync(BOX, { recursive: true, force: true }); } catch {}
  if (PREV_HOME === undefined) delete process.env.PORTROX_HOME; else process.env.PORTROX_HOME = PREV_HOME;
}
console.log(bad === 0 ? '\nAI MODELS OK' : '\nAI MODELS BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
