/**
 * Portrox store. Written ONLY by Studio UI endpoints. 0600 file in a 0700 dir.
 *
 * MODEL: ONE Supabase account (access token) -> MANY projects.
 *        Each site references a project_ref; credentials are never hand-copied
 *        into site.json. GitHub is one account with one PAT.
 *
 * PREDICATES ARE DISTINCT — do not conflate them:
 *   configured     = account access token present
 *   project_ready  = the bound project resolves to URL + publishable key
 *   db_ok          = project reports ACTIVE_HEALTHY (status OR health probe)
 *   schema_complete= Portrox migrations recorded for that project
 *
 * Never returned to the browser: access_token, db_password (any part), GitHub PAT.
 */
import { readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync, renameSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { BOOTSTRAP_FILES } from './supabase-mgmt.mjs';
export { BOOTSTRAP_FILES };

export const HOME = process.env.PORTROX_HOME || join(homedir(), '.portrox');
const FILE = join(HOME, 'config.json');
const GH_API = 'https://api.github.com';
const GH_VER = '2026-03-10';
export const SMART_GROUPS = ['americas', 'emea', 'apac'];
export const FREE_ACTIVE_PROJECT_LIMIT = 2;

const blankProject = () => ({
  ref: '', name: '', organization_slug: '', region: '', status: 'UNKNOWN',
  url: '', publishable_key: '', key_kind: '', created_at: '',
  db_password: '', db_password_stored: false,
  schema_applied: [], schema_via: '', schema_at: 0,
  health: '', health_at: 0, last_error: ''
});
const blank = () => ({
  supabase: { access_token: '', token_verified_at: 0, token_error: '', orgs: [], default_project_ref: '', projects: {} },
  github: { token: '', login: '', scopes: '' }
});

function ensureDir() {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  try { chmodSync(HOME, 0o700); } catch {}
}
export const refFromUrl = u => {
  const m = String(u || '').match(/^https:\/\/([a-z0-9-]+)\.supabase\.(?:co|in)$/i);
  return m ? m[1] : '';
};
const urlForRef = ref => ref ? 'https://' + ref + '.supabase.co' : '';
const healthy = p => /ACTIVE_HEALTHY/.test(String((p && (p.status || p.health)) || ''));

/** Self-heal: derive url/ref, migrate the legacy single-project shape. */
function normalize(c) {
  const b = blank();
  const out = {
    supabase: { ...b.supabase, ...(c.supabase || {}) },
    github: { ...b.github, ...(c.github || {}) }
  };
  const s = out.supabase;
  if (!s.projects || typeof s.projects !== 'object') s.projects = {};
  for (const [ref, p] of Object.entries(s.projects)) {
    const rec = { ...blankProject(), ...(p || {}) };
    rec.ref = rec.ref || ref;
    rec.url = rec.url || urlForRef(rec.ref);
    if (!Array.isArray(rec.schema_applied)) rec.schema_applied = [];
    s.projects[rec.ref] = rec;
  }
  if (s.url && !s.projects[refFromUrl(s.url)]) {
    const ref = refFromUrl(s.url);
    if (ref) {
      s.projects[ref] = {
        ...blankProject(), ref, name: ref, url: s.url,
        publishable_key: s.publishable_key || '', key_kind: s.publishable_key ? 'publishable' : '',
        region: s.region || '', status: s.db_ok ? 'ACTIVE_HEALTHY' : 'UNKNOWN',
        db_password: s.db_password || '', db_password_stored: Boolean(s.db_password),
        health: s.db_ok ? 'ACTIVE_HEALTHY' : '', health_at: s.db_checked_at || 0
      };
      if (!s.default_project_ref) s.default_project_ref = ref;
    }
  }
  if (!s.default_project_ref) {
    const keys = Object.keys(s.projects);
    if (keys.length) s.default_project_ref = keys[0];
  }
  for (const k of ['url', 'publishable_key', 'project_ref', 'db_password', 'db_host', 'db_port', 'db_user',
    'db_name', 'pooler_host', 'pooler_port', 'pooler_user', 'region', 'db_mode', 'db_ok', 'db_error',
    'db_checked_at', 'server_version', 'email', 'refresh_token', 'expires_at', 'user_id']) {
    delete s[k];
  }
  return out;
}

export function loadConfig() {
  ensureDir();
  if (existsSync(FILE) === false) return blank();
  try { return normalize(JSON.parse(readFileSync(FILE, 'utf8'))); }
  catch { return blank(); }
}
export function saveConfig(c) {
  ensureDir();
  const tmp = FILE + '.tmp';
  writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  renameSync(tmp, FILE);
  try { chmodSync(FILE, 0o600); } catch {}
}

const tail = s => (typeof s === 'string' && s.length > 6) ? s.slice(-4) : '';

/**
 * A project is schema-complete ONLY when every Portrox bootstrap migration is
 * recorded. A count >= 2 was wrong: two LEGACY migrations satisfied it while
 * public.sites did not exist.
 */
export function schemaComplete(rec) {
  const applied = (rec && rec.schema_applied) || [];
  return BOOTSTRAP_FILES.every(f => applied.includes(f));
}
export function schemaMissing(rec) {
  const applied = (rec && rec.schema_applied) || [];
  return BOOTSTRAP_FILES.filter(f => applied.includes(f) === false);
}

export function projectRecord(ref) {
  const c = loadConfig();
  return c.supabase.projects[ref] || null;
}
export function upsertProject(ref, patch) {
  const c = loadConfig();
  const cur = c.supabase.projects[ref] || { ...blankProject(), ref };
  const rec = { ...cur, ...patch, ref };
  rec.url = rec.url || urlForRef(ref);
  c.supabase.projects[ref] = rec;
  if (!c.supabase.default_project_ref) c.supabase.default_project_ref = ref;
  saveConfig(c);
  return rec;
}

/** Record versions observed in supabase_migrations (e.g. applied by the CLI). */
export function reconcileSchema(ref, versions, via) {
  const c = loadConfig();
  const cur = c.supabase.projects[ref];
  if (!cur) throw new Error('Unknown project ref: ' + ref);
  const merged = Array.from(new Set([...(cur.schema_applied || []), ...(versions || [])])).sort();
  cur.schema_applied = merged;
  if (via) cur.schema_via = via;
  cur.schema_at = Date.now();
  saveConfig(c);
  return merged;
}

/** Browser-safe. No access token, no DB password (not even a hint), no PAT. */
export function maskedConfig() {
  const c = loadConfig();
  const s = c.supabase, g = c.github;
  const projects = Object.values(s.projects).map(p => ({
    ref: p.ref, name: p.name, organization_slug: p.organization_slug, region: p.region,
    status: p.status, url: p.url, created_at: p.created_at,
    has_key: Boolean(p.publishable_key), key_kind: p.key_kind, key_tail: tail(p.publishable_key),
    schema_applied: p.schema_applied, schema_via: p.schema_via, schema_at: p.schema_at,
    schema_complete: schemaComplete(p),
    schema_missing: schemaMissing(p),
    health: p.health, health_at: p.health_at, healthy: healthy(p),
    db_password_stored: Boolean(p.db_password_stored),
    last_error: p.last_error
  }));
  const active = projects.filter(p => /ACTIVE/.test(p.status || '')).length;
  const def = s.projects[s.default_project_ref] || null;
  const derived = {
    configured: Boolean(s.access_token),
    project_ready: Boolean(def && def.url && def.publishable_key),
    project_ref: s.default_project_ref || '',
    url: (def && def.url) || '',
    has_key: Boolean(def && def.publishable_key),
    key_tail: tail(def && def.publishable_key),
    status: (def && def.status) || '',
    health: (def && def.health) || '',
    db_ok: healthy(def),
    schema_complete: schemaComplete(def),
    schema_missing: schemaMissing(def),
    schema_files: (def && (def.schema_applied || []).length) || 0,
    db_password_stored: Boolean(def && def.db_password_stored)
  };
  return {
    supabase: {
      ...derived,
      account: {
        configured: Boolean(s.access_token),
        token_tail: tail(s.access_token),
        verified_at: s.token_verified_at,
        error: s.token_error,
        orgs: s.orgs,
        default_project_ref: s.default_project_ref
      },
      projects,
      project_count: projects.length,
      active_count: active,
      free_limit: FREE_ACTIVE_PROJECT_LIMIT,
      smart_groups: SMART_GROUPS
    },
    github: {
      // A2: adopting the WSL gh session stores no token but IS connected.
      configured: Boolean(g.token || g.login),
      source: g.token ? 'portrox' : (g.login ? 'system' : 'none'),
      login: g.login, token_tail: tail(g.token), scopes: g.scopes
    }
  };
}

export function accessToken() {
  const c = loadConfig();
  if (!c.supabase.access_token) throw new Error('Supabase access token not set. Settings -> Supabase account.');
  return c.supabase.access_token;
}
export function setAccessToken(token, orgs) {
  const c = loadConfig();
  const t = String(token || '').trim();
  if (!t) {
    if (!c.supabase.access_token) throw new Error('Access token is required.');
  } else {
    if (!/^sbp_/.test(t)) throw new Error('Supabase personal access tokens start with sbp_.');
    c.supabase.access_token = t;
  }
  c.supabase.orgs = Array.isArray(orgs) ? orgs : c.supabase.orgs;
  c.supabase.token_verified_at = Date.now();
  c.supabase.token_error = '';
  saveConfig(c);
  return maskedConfig();
}
export function recordTokenError(msg) {
  const c = loadConfig();
  c.supabase.token_error = String(msg || '').slice(0, 300);
  saveConfig(c);
  return maskedConfig();
}
export function setDefaultProject(ref) {
  const c = loadConfig();
  if (!c.supabase.projects[ref]) throw new Error('Unknown project ref: ' + ref);
  c.supabase.default_project_ref = ref;
  saveConfig(c);
  return maskedConfig();
}
export function clearAccessToken() {
  const c = loadConfig();
  c.supabase.access_token = ''; c.supabase.orgs = []; c.supabase.token_verified_at = 0;
  saveConfig(c);
  return maskedConfig();
}

/** Strong, unique. Shown ONCE; Supabase cannot rotate it via the API. */
export function generateDbPassword() {
  return randomBytes(24).toString('base64url') + 'A7!';
}

export function assertPublicKey(key) {
  if (/^sb_(secret|service)_/.test(key)) throw new Error('REFUSING: secret/service key. Use the publishable key.');
  if (/^sb_(publishable|anon)_/.test(key)) return 'publishable';
  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return 'legacy-anon';
  throw new Error('Key must be sb_publishable_… or a legacy anon JWT.');
}

export function publicSupabaseFor(ref) {
  const c = loadConfig();
  const r = ref || c.supabase.default_project_ref;
  const p = r ? c.supabase.projects[r] : null;
  if (!p || !p.url || !p.publishable_key) return { url: '', publishable_key: '' };
  assertPublicKey(p.publishable_key);
  return { url: p.url, publishable_key: p.publishable_key };
}
export function publicSupabase() { return publicSupabaseFor(''); }

/** psql fallback only. Password lives in ENV, never argv. */
export function pgParams(ref) {
  const c = loadConfig();
  const p = c.supabase.projects[ref || c.supabase.default_project_ref];
  if (!p) throw new Error('No project bound to this site.');
  if (!p.db_password_stored || !p.db_password) throw new Error('DB password not stored for this project. Use the Management API path.');
  return { host: 'db.' + p.ref + '.supabase.co', port: 5432, user: 'postgres', database: 'postgres', password: p.db_password, mode: 'direct' };
}

export async function setGithub({ token }) {
  const c = loadConfig();
  let t = String(token || '').trim();
  if (!t) {
    if (!c.github.token) throw new Error('GitHub token is required on first setup.');
    t = c.github.token;
  }
  const r = await fetch(GH_API + '/user', {
    headers: { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': GH_VER, 'User-Agent': 'portrox' }
  });
  if (r.ok === false) throw new Error('GitHub token rejected (HTTP ' + r.status + '). Needs repo + workflow scope.');
  const j = await r.json();
  c.github.token = t; c.github.login = j.login || '';
  c.github.scopes = r.headers.get('x-oauth-scopes') || '';
  saveConfig(c);
  return maskedConfig();
}
// The terminal publishes through resolveGitAuth, which accepts the adopted
// system gh session. These guards demanded a STORED PAT instead, so the Studio's
// Publish button failed while every terminal release succeeded - two auth
// resolvers for one operation. Fall back to the same system session.
// The token goes into a header or env only: never logged, never returned.
// NOTE: a system session carries the scopes gh was granted; a PAT with extra
// scopes is still honoured first when one is stored.
function ghToken() {
  const c = loadConfig();
  if (c.github.token) return c.github.token;
  const r = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', timeout: 15000 });
  const t = String(r.stdout || '').trim();
  if (r.status === 0 && t) return t;
  throw new Error('Configure GitHub token in Settings first.');
}
export async function gh(path, opts = {}) {
  const c = loadConfig();
  const ght = ghToken();
  const r = await fetch(GH_API + path, {
    method: opts.method || 'GET',
    headers: {
      Authorization: 'Bearer ' + ght, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': GH_VER, 'User-Agent': 'portrox',
      ...(opts.body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  });
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: r.status, ok: r.ok, json, text };
}
export function gitEnv() {
  const c = loadConfig();
  const ght = ghToken();
  return {
    ...process.env, GH_TOKEN: ght, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/true',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'credential.helper',
    GIT_CONFIG_VALUE_1: '!f() { echo "username=x-access-token"; echo "password=$GH_TOKEN"; }; f'
  };
}
