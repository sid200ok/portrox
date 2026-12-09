/**
 * Publish photos and videos to a site. Usable today, from the terminal.
 *
 *   node scripts/posts.mjs list
 *   node scripts/posts.mjs add-video <url> --id <slug> --title "..."
 *   node scripts/posts.mjs add-photo <media-name> --id <slug> --title "..." [--alt "..."]
 *   node scripts/posts.mjs remove <id> --confirm <id>
 *
 * The Studio tab and the rendered section come next; this is the validated store
 * they will both use, so there is no second code path.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as P from '../packages/core/posts.mjs';

const argv = process.argv.slice(2);
const flag = n => { const i = argv.indexOf('--' + n); return i > -1 ? argv[i + 1] : null; };
const die = m => { console.log('FAIL ' + m); process.exit(1); };
const cmd = argv[0] || 'list';
const sites = existsSync('sites') ? readdirSync('sites').filter(d => existsSync(join('sites', d, 'site.json'))) : [];
if (!sites.length) die('no sites');
const site = flag('site') || sites[0];
if (!sites.includes(site)) die('unknown site: ' + site);
const REPO = process.cwd();

try {
  if (cmd === 'list') {
    const arr = P.loadPosts(REPO, site);
    console.log('site: ' + site + '   posts: ' + arr.length);
    for (const p of arr) {
      console.log('  ' + p.id.padEnd(20) + ' ' + p.kind.padEnd(6) + ' ' + p.title
        + (p.kind === 'video' ? '  [' + p.provider + ' ' + p.videoId + ']' : '  [' + p.src + ']'));
    }
    if (!arr.length) console.log('  (none yet)');
  } else if (cmd === 'add-video') {
    const url = argv[1];
    if (!url) die('usage: add-video <url> --id <slug> --title "..."');
    const out = P.addPost(REPO, site, { id: flag('id'), kind: 'video', title: flag('title'), url });
    const v = out[0];
    console.log('ADDED video ' + v.id + '  ' + v.provider + ' ' + v.videoId);
    console.log('embed origin is derived: ' + P.embedUrl(v));
    console.log('posts now: ' + out.length);
  } else if (cmd === 'add-photo') {
    const name = argv[1];
    if (!name) die('usage: add-photo <media-name> --id <slug> --title "..."');
    const src = name.startsWith('assets/media/') ? name : 'assets/media/' + name;
    const out = P.addPost(REPO, site, { id: flag('id'), kind: 'photo', title: flag('title'), alt: flag('alt'), src });
    console.log('ADDED photo ' + out[0].id + '  ' + out[0].src);
    console.log('posts now: ' + out.length);
  } else if (cmd === 'remove') {
    const id = argv[1];
    if (!id) die('usage: remove <id> --confirm <id>');
    const out = P.removePost(REPO, site, id, flag('confirm'));
    console.log('REMOVED ' + id + '   posts now: ' + out.length);
  } else {
    die('unknown command: ' + cmd + '. Use list | add-video | add-photo | remove');
  }
} catch (e) { die(e.message); }
process.exit(0);
