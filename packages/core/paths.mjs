/**
 * Every Portrox path, from ONE place. Nothing writes outside the repo.
 *
 * FUNCTIONS, NOT CONSTS. A shared const is evaluated once at first import and
 * cached, so a gate that sets PORTROX_HOME afterwards got the repo path instead of
 * its sandbox - and clearProvider wrote {} into the REAL store, destroying the
 * owner's AI key. Each consumer calls pxHome() at its OWN module scope.
 *
 * EXCEPTION, stated not hidden: systemd loads units only from its own search path.
 * Unit FILES live in <repo>/.portrox/systemd; installUnit() places a SYMLINK there.
 * Content inside; the pointer cannot be. Every writer uses installUnit so none can
 * silently revert to writing content outside.
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, '..', '..');
export const pxHome = () => process.env.PORTROX_HOME || join(REPO, '.portrox');
export const pxTmp = () => join(pxHome(), 'tmp');
export const pxLogs = () => join(pxHome(), 'logs');
export const pxPreviews = () => join(pxHome(), 'previews');
export const pxUnits = () => join(pxHome(), 'systemd');

export function ensureDirs() {
  for (const d of [pxHome(), pxTmp(), pxLogs(), pxPreviews(), pxUnits()]) {
    try { mkdirSync(d, { recursive: true, mode: 0o700 }); } catch {}
  }
  return pxHome();
}

/** Write the unit INSIDE the repo, then link it into systemd's search path. */
export function installUnit(name, content) {
  mkdirSync(pxUnits(), { recursive: true, mode: 0o700 });
  const file = join(pxUnits(), name);
  writeFileSync(file, content);
  spawnSync('systemctl', ['--user', 'link', file], { stdio: 'inherit' });
  spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'inherit' });
  return file;
}

/** Unlink from the search path, then remove the file. Both, or a dangling link. */
export function removeUnit(name) {
  const link = join(homedir(), '.config', 'systemd', 'user', name);
  try { if (existsSync(link)) unlinkSync(link); } catch {}
  try { unlinkSync(join(pxUnits(), name)); } catch {}
}
