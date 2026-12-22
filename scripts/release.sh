#!/usr/bin/env bash
# Release gate. A red suite was committed once with a message claiming it was
# green. verify-all must exit 0 before anything irreversible happens.
#
# ORDER, corrected twice, each time from an observed failure:
#   local backup -> daemon -> normalise -> suite (pre-publish) -> inventory
#   -> COMMIT -> publish -> live gate -> offsite backup -> PUSH
#
# Why COMMIT moved before publish: the previous order published the site AND
# pushed an encrypted offsite bundle, then let end-of-file-fixer abort the commit.
# Production ended up AHEAD of version control - a live artifact that no commit
# described. Every irreversible action must follow the commit, so the only
# possible divergence is repo-ahead-of-live, which is recoverable.
#
# Why normalise runs early: pre-commit exits non-zero when a hook MODIFIES a file.
# That is a fix, not a defect, but it aborts `git commit`. Cheap deterministic
# checks belong before the first irreversible action, not after it. The commit
# also retries ONCE, and only for the documented "files were modified" case.
#
# The live gate compares the published site to dist/, so it cannot run before
# publish. verify-all.sh honours PORTROX_SKIP_LIVE=1 and defers that one step here.
#
# Offsite key custody: generated and held by the Studio key store
# (~/.portrox/backup-key.json, 0600). No terminal secret prompt, no plaintext
# passphrase file, no secret in argv. PORTROX_SKIP_OFFSITE=1 skips deliberately.
#
#   bash scripts/release.sh "commit message"
set -uo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MSG="${1:-}"
[ -n "$MSG" ] || { echo "usage: bash scripts/release.sh \"commit message\""; exit 2; }

OFFSITE_STATE="skipped"
PP_CUSTODY="absent"
COMMITTED="no"; PUBLISHED="no"; LIVE_OK="no"; PUSHED="no"

state() {
  echo "---- release state ----"
  echo "committed=$COMMITTED  published=$PUBLISHED  live=$LIVE_OK  offsite=$OFFSITE_STATE  pushed=$PUSHED"
}
die() { echo "BLOCKED: $1"; state; exit 1; }

echo "== local backup =="
node scripts/backup-db.mjs || die "local backup failed"

echo "== daemon =="
# publish uses the modules directly, but verify-daemon needs a live process.
# start is health-aware and refuses to signal a recycled PID.
node packages/cli/portrox.mjs start || die "daemon would not start"
sleep 1

echo "== derived artifacts =="
# The share card is DERIVED from profile.json, exactly as HTML is derived from
# markdown. portrox build regenerates HTML but not the card, so editing the
# profile in the Studio left the card stale and blocked three releases. Telling
# the operator to remember a command was the wrong answer: a derived artifact
# belongs to the build. make-og is deterministic, and the freshness gate still
# proves the shipped bytes match the current profile - guaranteed by
# construction now, not by inspection.
# Every site, explicitly. make-og's bare default is a single hardcoded id, which
# is wrong for a multi-tenant engine: a second site would ship no card at all.
for d in sites/*/; do
  sid="$(basename "$d")"
  node scripts/make-og.mjs --site "$sid" || die "share card generation failed for $sid"
done

echo "== normalise (before anything irreversible) =="
if command -v pre-commit >/dev/null 2>&1; then
  if pre-commit run --all-files >/tmp/portrox-normalise.log 2>&1; then
    echo "OK   formatting hooks clean"
  else
    echo "NOTE hooks modified files on the first pass - re-running to confirm idempotence"
    pre-commit run --all-files >>/tmp/portrox-normalise.log 2>&1 \
      || { tail -30 /tmp/portrox-normalise.log; die "formatting hooks still fail after auto-fix"; }
    echo "OK   tree normalised, hooks now idempotent"
  fi
else
  echo "NOTE pre-commit not on PATH - the commit hook will still run, with one auto-fix retry"
fi

echo "== full suite (pre-publish) =="
PORTROX_SKIP_LIVE=1 bash scripts/verify-all.sh \
  || die "verify-all failed - nothing committed, nothing published, nothing pushed"

echo "== inventory =="
node scripts/inventory.mjs | tee /tmp/portrox-inventory.log
if grep -q 'INVENTORY GAPS=' /tmp/portrox-inventory.log; then
  echo "NOTE content gaps present - advisory, not blocking:"
  sed -n '/INVENTORY GAPS=/,$p' /tmp/portrox-inventory.log
fi

echo "== commit (before publish, so every live artifact has a commit) =="
if [ -z "$(git status --porcelain)" ]; then
  echo "NOTE nothing to commit - HEAD already covers this artifact"
  COMMITTED="already"
else
  git add -A || die "git add failed"
  if git commit -m "$MSG" >/tmp/portrox-commit.log 2>&1; then
    COMMITTED="yes"
  elif grep -q 'files were modified by this hook' /tmp/portrox-commit.log; then
    echo "NOTE a hook auto-fixed files - re-staging and retrying ONCE"
    git add -A
    git commit -m "$MSG" >>/tmp/portrox-commit.log 2>&1 \
      || { cat /tmp/portrox-commit.log; die "git commit failed after the auto-fix retry"; }
    COMMITTED="yes"
  else
    cat /tmp/portrox-commit.log
    die "git commit failed - nothing published, nothing pushed"
  fi
  echo "OK   committed $(git rev-parse --short HEAD)"
fi

echo "== publish =="
node scripts/publish-site.mjs \
  || die "publish failed - the commit exists locally but nothing shipped; fix and re-run, do not push"
PUBLISHED="yes"

echo "== live artifact =="
node scripts/run-gate.mjs scripts/verify-live.mjs \
  || die "the live site does not match the verified build - committed and published, NOT pushed"
LIVE_OK="yes"

echo "== live share image =="
node scripts/verify-meta.mjs --live \
  || die "the share card is not fetchable at its live URL - committed and published, NOT pushed"

echo "== backup destination =="
# Owner directive: the backup system MUST NOT push to GitHub. No git, no network.
# The local snapshot above is fail-closed, integrity-gated and restore-proven.
# It is ONE copy on the same disk as the repo. That is stated, never hidden.
OFFSITE_STATE="local only - NO second copy"
PP_CUSTODY="not used (no remote backup)"
echo "NOTE backups stay in backups/<ref>/ on this machine only."
echo "NOTE nothing is pushed to GitHub. Durability is ONE copy until you choose"
echo "     a non-GitHub destination (external drive, S3/R2, SFTP)."

# The publisher may record registration/publish state in site.json. Capture it so
# the pushed tree is exactly what produced the live artifact.
if [ -n "$(git status --porcelain)" ]; then
  echo "== publish state =="
  git add -A && git commit -m "chore(release): publish state recorded by the publisher" \
    || die "publish-state commit failed"
fi

echo "== push =="
if [ -n "$(git status --porcelain)" ]; then
  die "the working tree is dirty after publish - the live artifact is NOT fully committed"
fi
git push origin main || die "git push failed - published, live and committed locally; push when connectivity returns"
PUSHED="yes"

echo "RELEASE OK (backup: $OFFSITE_STATE)"
echo "DURABILITY: this release wrote ONE local copy under backups/<ref>/."
echo "A second copy exists only if you have synced one. Verify, do not assume:"
echo "  node scripts/verify-second-copy.mjs --path <dir> [--cloud-synced]"
echo "passphrase custody: $PP_CUSTODY"
state
