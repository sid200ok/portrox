#!/usr/bin/env bash
# Ordered gates. Names the next required action instead of a bare failure.
set -uo pipefail
export PATH="$HOME/.local/bin:$PATH"
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Count EXECUTIONS, not lines in this file. The old summary grepped its own source
# for 'step ', so it counted the live gate even when PORTROX_SKIP_LIVE skipped it,
# and it counted shell preconditions as gates. A number read from text is not a
# measurement of what ran.
STEPS=0
SKIPPED=0
step(){ STEPS=$((STEPS+1)); printf '\n=== %s ===\n' "$1"; }
stop(){ printf '\nBLOCKED: %s\n' "$1"; exit 1; }

step "module syntax"
node scripts/run-gate.mjs scripts/verify-syntax.mjs || stop "a module does not parse"
step "scratch isolation and hygiene"
node scripts/run-gate.mjs scripts/verify-hygiene.mjs || stop "scratch can escape into another project"
step "tool pins (local == CI)"
node scripts/run-gate.mjs scripts/verify-tool-pins.mjs || stop "local and CI tool versions have drifted"
step "preflight"
node scripts/run-gate.mjs scripts/preflight.mjs || stop "preflight failed"

step "emitted browser script"
node scripts/run-gate.mjs scripts/verify-ui.mjs || stop "emitted UI script invalid — pages would render empty"

step "supabase management surface"
node scripts/run-gate.mjs scripts/verify-supabase.mjs || stop "Supabase Management API gate failed"

step "github operations surface"
node scripts/run-gate.mjs scripts/verify-github.mjs --write || stop "GitHub operations gate failed"

step "auth lifecycle regression (sandbox)"
node scripts/run-gate.mjs scripts/verify-auth.mjs || stop "auth regression failed"

step "build"
portrox build --all || stop "build failed"

step "render"
node scripts/run-gate.mjs scripts/verify-render.mjs || stop "render verification failed"
step "templates render as themselves"
step "css rule helper"
node scripts/run-gate.mjs scripts/verify-css-rule.mjs || stop "the shared CSS-rule helper is wrong"
step "hero background layers"
node scripts/run-gate.mjs scripts/verify-hero-bg.mjs || stop "the hero background layers are wrong"
step "ai model availability"
node scripts/run-gate.mjs scripts/verify-ai-models.mjs || stop "the model scan cannot separate listed from working"
step "background layers"
node scripts/run-gate.mjs scripts/verify-bg-layers.mjs || stop "a background layer property is wrong"
step "background wiring"
node scripts/run-gate.mjs scripts/verify-bg-wiring.mjs || stop "a background target is not reachable from the renderer"
step "manifest coverage"
node scripts/run-gate.mjs scripts/verify-manifest.mjs || stop "a shipped module is not enumerated in preflight"
step "avatar pointer"
node scripts/run-gate.mjs scripts/verify-avatar.mjs || stop "a dangling avatar emits a broken image"
step "post timestamps"
node scripts/run-gate.mjs scripts/verify-post-time.mjs || stop "a post timestamp is wrong or removal is locked out"
node scripts/run-gate.mjs scripts/verify-templates.mjs || stop "a template does not render as itself"
step "text fills every template"
node scripts/run-gate.mjs scripts/verify-template-fill.mjs || stop "text does not fill the width in every template"
step "keepalive mechanism"
node scripts/run-gate.mjs scripts/verify-keepalive.mjs || stop "project liveness is not guaranteed"
step "posts"
node scripts/run-gate.mjs scripts/verify-posts.mjs || stop "a post is unsafe"
step "live posts window"
node scripts/run-gate.mjs scripts/verify-postwin.mjs || stop "the live window does not rotate"

step "public payment panel"
node scripts/run-gate.mjs scripts/verify-pay-panel.mjs || stop "public payment panel leaks or misrenders"

step "checkout reference loop"
node scripts/run-gate.mjs scripts/verify-checkout.mjs || stop "checkout reference loop is unsafe"

step "AI task execution"
node scripts/run-gate.mjs scripts/verify-ai-tasks.mjs || stop "AI task execution is unsafe"

step "payment registry and signatures"
node scripts/run-gate.mjs scripts/verify-payments.mjs || stop "payment registry or signature verification is wrong"

step "AI provider flow"
node scripts/run-gate.mjs scripts/verify-ai-provider.mjs || stop "AI provider flow is not provable"

step "intro wizard"
node scripts/run-gate.mjs scripts/verify-intro.mjs || stop "intro wizard breaks the homepage heading invariant"
step "intro limits"
node scripts/run-gate.mjs scripts/verify-intro-limits.mjs || stop "the intro limits regressed breaks the homepage heading invariant"

step "media round trip"
node scripts/run-gate.mjs scripts/verify-media.mjs || stop "media pipeline does not round-trip safely"
step "photo by link (SSRF guard)"
node scripts/run-gate.mjs scripts/verify-fetch-image.mjs || stop "the image fetch guard is bypassable"

step "inbox round trip"
node scripts/run-gate.mjs scripts/verify-inbox.mjs || stop "inbox does not round-trip safely"

step "content editor round trip"
node scripts/run-gate.mjs scripts/verify-content-api.mjs || stop "content store does not round-trip safely"
step "content creation boundary"
node scripts/run-gate.mjs scripts/verify-content-create.mjs || stop "content store does not round-trip safely"

step "content structure"
node scripts/run-gate.mjs scripts/verify-content.mjs || stop "rendered content has structural defects (duplicate h1, broken refs, missing meta)"

step "daemon"
node scripts/run-gate.mjs scripts/verify-daemon.mjs || stop "daemon verification failed"
step "cli commands"
node scripts/run-gate.mjs scripts/verify-cli.mjs || stop "a portrox command does not work"

step "credential strength gate"
WEAK="$(node -e 'import("./packages/cli/auth-store.mjs").then(m=>process.stdout.write(m.publicState().weakPassword?"yes":"no"))')"
echo "default password active: $WEAK"
[ "$WEAK" = "no" ] || stop "Studio password is still the default. Settings -> Security -> Change credentials, set a new PASSWORD (a username change does not count)."

step "config precondition"
CFG="$(node -e 'import("./packages/cli/config-store.mjs").then(m=>{const c=m.loadConfig();const s=c.supabase||{},g=c.github||{};process.stdout.write([s.access_token?"sb":"-",Object.keys(s.projects||{}).length?"proj":"-",(g.token||g.login)?"gh":"-"].join(" "))})')"
echo "config: $CFG"
case "$CFG" in
  "sb proj gh") echo "all credentials present" ;;
  *) stop "Setup incomplete. Settings -> Supabase account (paste sbp_ token, validate) -> bind/apply a project to the site -> Settings -> GitHub (PAT)." ;;
esac

step "rpc (positive)"
node scripts/run-gate.mjs scripts/verify-rpc.mjs --positive || stop "RPC positive gate failed — Register then Publish the site in the Studio"

step "authenticated attack surface"
node scripts/run-gate.mjs scripts/audit-auth.mjs || stop "authenticated attack surface failed - signup, anonymous sign-in or a write policy is not provably guarded"
step "schema parity (mirrors vs declared legacy)"
node scripts/run-gate.mjs scripts/verify-migrations.mjs || stop "schema parity failed - a migration is neither byte-mirrored nor declared legacy"
step "availability sync"
node scripts/run-gate.mjs scripts/sync-availability.mjs || stop "availability sync failed - the table does not match availability.json"
step "availability enforcement"
node scripts/run-gate.mjs scripts/verify-availability.mjs || stop "availability enforcement failed - booking rules are not provably enforced"
step "intake ceilings (no client-header trust)"
node scripts/run-gate.mjs scripts/verify-intake.mjs || stop "intake ceilings failed - a limit is missing or trusts a client header"
step "visitor refusal messages"
node scripts/run-gate.mjs scripts/verify-form-messages.mjs || stop "a server refusal code has no visitor-facing message"
step "share card freshness"
node scripts/run-gate.mjs scripts/make-og.mjs --check || stop "the committed share card no longer matches profile.json - run node scripts/make-og.mjs"
step "search snippets and share cards"
node scripts/run-gate.mjs scripts/verify-meta.mjs || stop "a page has a weak snippet or declares a share card it cannot fill"
step "acceptance ledger consistency"
node scripts/run-gate.mjs scripts/verify-acceptance.mjs || stop "the launch acceptance record is inconsistent - a sign-off with open boxes or a stale commit"
step "site intake state (pause/resume)"
node scripts/run-gate.mjs scripts/verify-site-state.mjs || stop "pause/resume does not control intake, or the site was left in the wrong state"
step "intake controls routed and gated"
node scripts/run-gate.mjs scripts/verify-site-api.mjs || stop "the intake controls are unrouted, ungated, or the row would lie about being live"
step "no backup path reaches GitHub"
node scripts/run-gate.mjs scripts/verify-no-remote-backup.mjs || stop "a backup path can still push to GitHub - owner directive violated"
step "backup integrity (every table covered)"
node scripts/run-gate.mjs scripts/verify-backup-integrity.mjs || stop "a snapshot is missing tables - a partial backup is not a backup"
step "backup depth (offsite never shrinks)"
node scripts/run-gate.mjs scripts/verify-backup-depth.mjs || stop "offsite backup history shrank or is not a real second copy"
step "database audit (grants, RLS, future booking)"
node scripts/run-gate.mjs scripts/audit-db.mjs || stop "database audit failed - grants, RLS or booking are not provably correct"

step "restore proof (scratch schema)"
node scripts/run-gate.mjs scripts/restore-db.mjs || stop "latest backup is not restorable"

step "probe cleanup"
node scripts/run-gate.mjs scripts/clean-probes.mjs || stop "probe cleanup failed - production inbox is accumulating test rows"

step "contact consistency"
node scripts/run-gate.mjs scripts/check-contact.mjs || stop "contact details disagree across site profiles and documents"

step "profile handle"
node scripts/run-gate.mjs scripts/check-profile.mjs || stop "profile links do not match the authenticated GitHub handle"

if [ "${PORTROX_SKIP_LIVE:-0}" = "1" ]; then
  SKIPPED=$((SKIPPED+1))
  echo "NOTE live gate deferred to release.sh (runs after publish)"
else
step "live"
node scripts/run-gate.mjs scripts/verify-live.mjs || stop "live site is not Portrox output yet — click Publish in the Studio"
fi

step "secrets"
bash scripts/audit-secrets.sh || stop "secret audit failed"

printf 'PORTROX SUITE VERIFIED (%s steps executed, %s deferred)\n' "$STEPS" "$SKIPPED"
[ "$SKIPPED" = "0" ] || printf 'NOTE a deferred step is NOT a verified step. release.sh runs the live gate after publish.\n'
