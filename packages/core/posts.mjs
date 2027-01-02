/**
 * Posts: photos and videos published to a site.
 *
 * A post is DATA in data/posts.json, shape list, written through the same guarded
 * content store as everything else - so it is validated, archived and atomic.
 *
 * VIDEO IS A LINK, NOT BYTES. A URL has no size, which is what makes "no upload
 * limit" true without hitting the Pages 100 MB cap, the orphan re-push cost, or
 * the base64 memory ceiling. Only YouTube and Vimeo are accepted, by parsed id,
 * never by storing a caller-supplied embed URL - that would let a caller point an
 * iframe anywhere.
 *
 * PHOTOS REFERENCE LOCAL MEDIA ONLY. A remote <img src> would break the zero-CDN
 * invariant the renderer is gated on. Fetching a remote photo into local media is
 * a separate piece needing an SSRF guard; it is not pretended here.
 *
 * posted_at IS A FULL INSTANT, set server-side. It used to be truncated to a date
 * at write time, discarding the clock. Two shapes are accepted so legacy data and
 * the gates that seed date-only values keep working.
 *
 * REMOVAL IS LENIENT. Validating stamps on the removal path reintroduced the very
 * lockout the media check was relaxed to prevent: one malformed sibling made every
 * removal throw. Removal preserves an unparseable survivor stamp as-is; a NEW
 * write still refuses it. Removal can never make the state worse.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as CS from '../cli/content-store.mjs';
import { isStamp, stampNow, MAX_STAMP } from './post-time.mjs';

const FILE = 'data/posts.json';
const ID = /^[a-z0-9][a-z0-9-]{2,40}$/;
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

export class PostError extends Error { constructor(m, c) { super(m); this.code = c || 400; } }

/** Parse a video URL into a provider and a validated id. Never trust an embed URL. */
export function parseVideoUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { throw new PostError('not a URL'); }
  if (u.protocol !== 'https:') throw new PostError('video links must be https');
  if (u.username || u.password) throw new PostError('credentials in a video URL are refused');
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  let provider = null, id = null;
  if (host === 'youtu.be') { provider = 'youtube'; id = u.pathname.slice(1); }
  else if (host === 'youtube.com' || host === 'm.youtube.com') {
    if (u.pathname === '/watch') { provider = 'youtube'; id = u.searchParams.get('v'); }
    else if (/^\/(shorts|embed)\/[^/]+$/.test(u.pathname)) { provider = 'youtube'; id = u.pathname.split('/')[2]; }
  } else if (host === 'vimeo.com') {
    if (/^\/\d+$/.test(u.pathname)) { provider = 'vimeo'; id = u.pathname.slice(1); }
  } else if (host === 'player.vimeo.com') {
    if (/^\/video\/\d+$/.test(u.pathname)) { provider = 'vimeo'; id = u.pathname.split('/')[2]; }
  }
  if (!provider) throw new PostError('only YouTube and Vimeo links are accepted');
  id = String(id || '');
  if (provider === 'youtube' && !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new PostError('malformed YouTube id');
  if (provider === 'vimeo' && !/^\d{6,12}$/.test(id)) throw new PostError('malformed Vimeo id');
  return { provider, videoId: id };
}

/** The embed origin is DERIVED from the provider, never supplied by the caller. */
export function embedUrl(p) {
  if (p.provider === 'youtube') return 'https://www.youtube-nocookie.com/embed/' + p.videoId;
  if (p.provider === 'vimeo') return 'https://player.vimeo.com/video/' + p.videoId;
  throw new PostError('unknown provider');
}

export function validatePost(o, repo, siteId, opts = {}) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new PostError('a post must be an object');
  if (!ID.test(String(o.id || ''))) throw new PostError('id must be lowercase letters, digits and dashes, 3-41 chars');
  const kind = String(o.kind || '');
  if (kind !== 'photo' && kind !== 'video') throw new PostError('kind must be photo or video');
  const title = clean(o.title, 120);
  if (title.length < 2) throw new PostError('title is required, 2-120 chars');
  // BOUNDED AND CALENDAR-CHECKED. Every other field is cleaned or regex-checked;
  // this one accepted any string of any length. On the lenient (removal) path an
  // unparseable survivor is PRESERVED, so removal is never locked out.
  const rawStamp = String(o.posted_at == null ? '' : o.posted_at);
  if (!isStamp(rawStamp) && opts.lenient !== true) {
    throw new PostError('posted_at must be an ISO instant or YYYY-MM-DD, at most ' + MAX_STAMP + ' chars');
  }
  const out = { id: o.id, kind, title, caption: clean(o.caption, 300), alt: clean(o.alt, 200), posted_at: rawStamp };
  if (kind === 'video') {
    const p = parseVideoUrl(o.url || ('https://' + (o.provider === 'vimeo' ? 'vimeo.com/' : 'youtu.be/') + (o.videoId || '')));
    out.provider = p.provider; out.videoId = p.videoId;
  } else {
    const src = String(o.src || '');
    if (!/^assets\/media\/[A-Za-z0-9._-]+$/.test(src)) throw new PostError('a photo must reference assets/media/<name> - a remote image would break zero-CDN');
    // src is the PUBLISHED path (assets/media/<name>). The SOURCE layout is
    // assets/<name>: render copies sites/<id>/assets/ into dist/assets/media/.
    const name = src.split('/').pop();
    // Existence is checked for ADDS and EDITS. REMOVAL relaxes it: deleting a
    // media file used to make the whole list unwritable, so the owner could not
    // remove ANY post - not even an unrelated one - and could not build.
    if (opts.checkMedia !== false && repo && siteId && !existsSync(join(repo, 'sites', String(siteId), 'assets', name))) throw new PostError('no such media file: ' + name + ' (expected at sites/' + siteId + '/assets/)');
    out.src = src;
  }
  return out;
}

export function loadPosts(repo, siteId) {
  try {
    const r = CS.readContent(repo, siteId, FILE);
    const arr = JSON.parse(r.text);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

export function savePosts(repo, siteId, arr, opts = {}) {
  if (!Array.isArray(arr)) throw new PostError('posts must be an array');
  const seen = new Set();
  const out = arr.map(o => {
    const v = validatePost(o, repo, siteId, opts);
    if (seen.has(v.id)) throw new PostError('duplicate post id: ' + v.id);
    seen.add(v.id);
    return v;
  });
  CS.writeContent(repo, siteId, FILE, JSON.stringify(out, null, 2) + '\n');
  return out;
}

export function addPost(repo, siteId, o) {
  // GUARD BEFORE ANY WRITE. The file used to be CREATED before validation, so a
  // REFUSED post left data/posts.json behind: the artifact digest moved, acceptance
  // expired, and the editable-file count grew - all for a rejected action.
  const v = validatePost(o, repo, siteId);
  const arr = loadPosts(repo, siteId);
  if (arr.some(x => x.id === v.id)) throw new PostError('a post with that id already exists: ' + v.id, 409);
  if (!existsSync(join(repo, 'sites', String(siteId), FILE))) CS.createContent(repo, siteId, FILE);
  v.posted_at = stampNow();
  return savePosts(repo, siteId, [v, ...arr]);
}

export function removePost(repo, siteId, id, confirm) {
  if (confirm !== id) throw new PostError('confirmation must equal the post id', 403);
  const arr = loadPosts(repo, siteId);
  if (!arr.some(x => x.id === id)) throw new PostError('no such post: ' + id, 404);
  return savePosts(repo, siteId, arr.filter(x => x.id !== id), { checkMedia: false, lenient: true });
}
