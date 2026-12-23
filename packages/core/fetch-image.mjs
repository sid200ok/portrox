/**
 * Fetch a remote image into LOCAL media. Zero-CDN means the published page never
 * references a remote origin, so a link is resolved to bytes ONCE, at authoring
 * time, and stored through the SAME guarded store as an upload.
 *
 * THIS IS AN SSRF SURFACE. The guard is the feature:
 *   https only; no credentials; DNS resolved ONCE and PINNED into the socket via
 *   a vetted lookup, so the address checked IS the address connected to - a
 *   separate pre-flight resolution leaves a DNS-rebinding window;
 *   redirects re-vetted per hop and capped; magic bytes, not content-type;
 *   size enforced while streaming; hard timeout.
 */
import { request as httpsRequest } from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';
import * as MD from '../cli/media-store.mjs';

export class FetchError extends Error { constructor(m, c) { super(m); this.code = c || 400; } }

const MAX_HOPS = 3;
const TIMEOUT_MS = 20000;

export function isPrivate(addr) {
  const a = String(addr || '').toLowerCase();
  if (a === '::1' || a === '::' || a.startsWith('fe80') || a.startsWith('fc') || a.startsWith('fd')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (!m) return false;
  const o1 = Number(m[1]), o2 = Number(m[2]);
  if (o1 === 0 || o1 === 127 || o1 === 10) return true;
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true;
  if (o1 === 192 && o2 === 168) return true;
  if (o1 === 169 && o2 === 254) return true;
  if (o1 >= 224) return true;
  return false;
}

/** The socket uses THIS lookup. Private answers are removed before connecting. */
function vettedLookup(hostname, options, cb) {
  if (isIP(hostname)) {
    if (isPrivate(hostname)) return cb(new FetchError('refusing a private address: ' + hostname, 403));
    const fam = isIP(hostname);
    return options && options.all ? cb(null, [{ address: hostname, family: fam }]) : cb(null, hostname, fam);
  }
  dnsLookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(new FetchError('cannot resolve host: ' + hostname, 400));
    const ok = (addrs || []).filter(a => !isPrivate(a.address));
    if (!ok.length) return cb(new FetchError('host resolves to a private address: ' + hostname, 403));
    if (options && options.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });
}

export function parseHttpsUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { throw new FetchError('not a URL'); }
  if (u.protocol !== 'https:') throw new FetchError('image links must be https');
  if (u.username || u.password) throw new FetchError('credentials in an image URL are refused');
  if (!u.hostname) throw new FetchError('no host');
  return u;
}

/** One GET, pinned lookup, streaming size cap. Returns {status, headers, buf}. */
function get(u, limit) {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(u, { method: 'GET', lookup: vettedLookup, timeout: TIMEOUT_MS }, res => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400) { res.resume(); return resolve({ status, headers: res.headers, buf: null }); }
      if (status !== 200) { res.resume(); return resolve({ status, headers: res.headers, buf: null }); }
      const chunks = []; let total = 0;
      res.on('data', c => {
        total += c.length;
        if (total > limit) { req.destroy(); return reject(new FetchError('too large: over ' + limit + ' bytes', 413)); }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status, headers: res.headers, buf: Buffer.concat(chunks) }));
      res.on('error', e => reject(new FetchError('stream error: ' + e.message, 502)));
    });
    req.on('timeout', () => { req.destroy(); reject(new FetchError('timeout', 504)); });
    req.on('error', e => reject(e instanceof FetchError ? e : new FetchError('request failed: ' + e.message, 502)));
    req.end();
  });
}

// net.connect SKIPS the lookup option for an IP LITERAL, so vettedLookup never
// runs for https://127.0.0.1/ or https://169.254.169.254/. The pinned lookup
// protects DNS names against rebinding; literals must be refused BEFORE the
// socket. Brackets stripped: URL.hostname returns '[::1]' for IPv6.
function assertNotPrivateLiteral(u) {
  const h = String(u.hostname || '').replace(/^\[|\]$/g, '');
  if (isIP(h) && isPrivate(h)) throw new FetchError('refusing a private address: ' + h, 403);
}

export async function fetchImageToMedia(repo, siteId, rawUrl, { name, alt = '', kind = 'post' } = {}) {
  let u = parseHttpsUrl(rawUrl);
  assertNotPrivateLiteral(u);
  let r = null;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    r = await get(u, MD.MAX_BYTES);
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers && r.headers.location;
      if (!loc) throw new FetchError('redirect with no Location', 502);
      if (hop === MAX_HOPS) throw new FetchError('too many redirects', 502);
      u = parseHttpsUrl(new URL(loc, u).href);
      assertNotPrivateLiteral(u);   // a redirect may point at a literal too
      continue;
    }
    break;
  }
  if (!r || r.status !== 200) throw new FetchError('fetch failed: HTTP ' + (r && r.status), 502);
  const buf = r.buf;
  if (!buf || !buf.length) throw new FetchError('empty body', 502);
  const ext = (() => {
    if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
    if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
    if (buf.subarray(0, 3).toString('ascii') === 'GIF') return 'gif';
    throw new FetchError('not a supported image by magic bytes', 415);
  })();
  const base = String(name || u.pathname.split('/').pop() || 'linked')
    .replace(/\.[a-z0-9]+$/i, '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60) || 'linked';
  return MD.uploadMedia(repo, siteId, base + '.' + ext, buf.toString('base64'), { alt, kind });
}
