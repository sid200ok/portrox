/**
 * What a human actually looked at is the artifact CONTENT, not a commit id.
 *
 * WHY: signing a commit and then comparing the working tree to it created a
 * deadlock. Modify the Studio -> dirty -> gate fails. Re-sign at HEAD -> still
 * dirty -> fails. Commit -> needs release -> needs the gate -> fails. Nothing with
 * an artifact change could ever ship. The css probe passed because it RESTORED the
 * file; the real workflow was never run.
 *
 * A digest of the artifact bytes is stable across a commit and changes when the
 * artifact changes. That is exactly the property acceptance needs.
 *
 * The derived share card is excluded: make-og rewrites it every build and its
 * freshness is gated separately.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export const ARTIFACT = ['sites', 'templates', 'packages/core', 'packages/cli/studio-ui.mjs', 'packages/cli/studio-daemon.mjs'];
const DERIVED = /assets[\\/]covers[\\/]og-card\.png$/;
// .content-history is an ARCHIVE OF PAST STATES, not the current artifact.
// Including it moved the digest on every write even when the final bytes were
// identical - edit a file, revert it, and acceptance expired for nothing.
const HISTORY = /[\\/]\.content-history[\\/]/;
// A .bak file is PATCH DEBRIS, not artifact. Including it meant creating a backup
// moved the digest and deleting it moved it again, so acceptance expired on
// cleanup rather than on a change to what a human checked. Same class as the
// archive exclusion above; this is the filter that was missing.
const DEBRIS = /\.bak(\.|$)/;

function walk(p, out) {
  let st; try { st = statSync(p); } catch { return out; }
  if (st.isDirectory()) { for (const n of readdirSync(p).sort()) walk(join(p, n), out); }
  else if (!DERIVED.test(p) && !HISTORY.test(p) && !DEBRIS.test(p)) out.push(p);
  return out;
}

/** Stable 16-hex digest over every artifact file's path and bytes. */
export function artifactDigest() {
  const files = [];
  for (const a of ARTIFACT) walk(a, files);
  files.sort();
  const h = createHash('sha256');
  for (const f of files) { h.update(f); h.update('\0'); h.update(readFileSync(f)); h.update('\0'); }
  return h.digest('hex').slice(0, 16);
}

if (process.argv[1] && process.argv[1].endsWith('artifact-digest.mjs')) {
  console.log(artifactDigest());
}
