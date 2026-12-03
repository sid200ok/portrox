# Portrox decision ledger

Settled decisions are NOT re-opened in review. Change one only with a new dated
entry that says what superseded it and which gate proves the new behaviour.

## Settled

| id | Decision | Why | Evidence |
|-|-|-|-|
| D1 | Canonical public handle is **sid200ok** | repo, PAT account and live site all use it | check-profile gate |
| D2 | Reuse Supabase project nwpolajiufkxpvgdeddi | legacy tables renamed and locked, keepalive repointed | verify-supabase |
| D3 | GitHub Pages hosts the site; Supabase hosts data only | a static site cannot hold a secret | publish + live gates |
| D4 | Studio binds 127.0.0.1 with a kernel-assigned port, never a fixed port | no public authoring surface, no port collisions | verify-daemon |
| D5 | Content files under sites/ are canonical; the DB is canonical for intake, site registry, media metadata and system pages | the renderer is file-driven and offline-capable | content-api + render gates |
| D6 | GitHub access may use the system gh credential as a disclosed fallback | it is printed as "via system" in status and preflight | verify-git-auth |
| D8 | multiple_permissive_policies and unused_index advisories are deferred | near-empty database; consolidating RLS risks access control for no gain | verify-supabase NOTE lines |
| D9 | Payments: manual and hosted_link work today; stripe, razorpay and hyperswitch require a server holding the secret key | a publishable key cannot create orders | verify-payments |
| D10 | AI is draft-only. Nothing auto-sends, publishes or charges | the operator stays in the loop | verify-ai-tasks |
| D11 | Backups are AES-256-GCM encrypted offsite; the key lives in the Studio key store | release must never take a secret in argv | backup + restore gates |
| D12 | Booking rules are enforced in SQL from public.availability, synced from availability.json. No row means fail closed | rendered-but-unenforced rules accepted a Sunday 03:00 booking | verify-availability |
| D13 | Slot duration is server-owned. A mismatched p_minutes is refused, never clamped | clamping let a visitor take a four-hour block silently | verify-availability |
| D14 | The inbox shows the visitor's wall clock in the site timezone | to_char on a timestamptz rendered UTC, 5:30 away from the pick | verify-availability |
| D15 | Overlap is a BEFORE trigger under a per-site advisory lock, not a GiST EXCLUDE constraint | timestamptz + interval is STABLE, so Postgres refused the index expression with 42P17. A trigger needs no immutability and no extension | verify-availability |
| D16 | The intake limiter is a count of LIVE submission rows, not a counter table | portrox_submit counts rows for (site, email OR ip) in the last hour, limit 5; portrox_private holds zero tables. Probe cleanup therefore resets it, so gates may use the real door | portrox_submit body, read 2026-11-27 |
| D17 | Release order is backup, daemon, verify, publish, live, offsite, commit | the previous order published and pushed an immutable offsite bundle before verifying, so a red run still shipped | release.sh |
| D18 | Every supabase migration is byte-mirrored or declared legacy with a reason | 19 source files against 12 mirrors went unnoticed; a self-hoster would get a different schema | verify-migrations |

## D7 - anonymous intake doors, stated as they actually are

Anonymous execute is granted on exactly three SECURITY DEFINER functions.
The advisor flags all three; they are accepted individually, not as a class.

| door | rate limited | site scoped | validates before write | write-once / constrained | returns visitor data |
|-|-|-|-|-|-|
| portrox_submit | yes: 5 live rows/hour per site, matched on email OR ip | yes (p_site) | yes | insert only | no |
| portrox_book | inherits submit. Refusals return BEFORE submit, so they write nothing and are unmetered | yes (p_site) | yes | slot held by overlap check plus trigger; the race loser deletes its own submission | no |
| portrox_payment_ref | **NO** | **indirect only** - takes p_appointment, resolves the site from the row | yes | write-once, never changes status, refuses cancelled | no |

portrox_payment_ref is accepted because it writes one bounded string to a row
identified by an unguessable UUIDv4, is write-once, and returns no visitor data.
It is NOT accepted as rate-limited: it is not. Its distinct error codes are a
state oracle on appointment UUIDs. Both facts are open item O8.

Two claims in earlier versions of this file were wrong and are corrected here:
- 2026-11-27: it said all three doors were rate-limited. Asserted from the
  advisor allowlist instead of the function body. portrox_payment_ref is not.
- 2026-11-27: it said a full suite inherently spends the five-row allowance and
  therefore cannot include an end-to-end booking proof. Wrong: the limiter counts
  live rows and every gate deletes its probes, so cleanup resets it. The five
  rows were one gate's own un-cleaned residue. The full proof is the default again.

## Standing rules

- R1 Timezone: booking logic never uses host local time. The host is currently
  Asia/Amman (+03); the site timezone in availability.json is the only authority.
- R2 Never rewrite a file that has not been read in this session. Large or unread
  files get asserted, anchored patches with a backup and a rollback.
- R3 A gate that asserts over zero items must say so. Vacuous passes are labelled.
- R4 Truncated output must print "showing N of M".
- R5 Gate labels name the phases actually covered, not a historical phase.
- R6 A signed launch acceptance is invalidated when the behaviour it covers
  changes. Re-run, then re-sign against the new commit.
- R7 A probe must derive its inputs from the same rules the code enforces. A probe
  that invents a slot proves usability, not correctness.
- R8 Never fabricate content to satisfy a gate. A missing description is an
  authoring task with a named file, not text the normalizer invents.
- R9 A refusal test must print the identity it actually sent. A test labelled
  "unknown site" that silently used the real site id is worse than no test.
- R10 No irreversible action before verification. Publish, offsite push and commit
  all follow a green suite.

## Open (must close before announcing)

| id | Item | Owner |
|-|-|-|
| O2 | Booking is a request until a notification channel exists | build |
| O3 | Confirm the password-manager key fingerprint matches the Studio key store | operator |
| O5 | Real 50-160 char descriptions for book and services; avatar and OG image | build |
| O6 | Visitor notice for AI processing and offsite storage of messages | build |
| O7 | LAUNCH.md section 3 quotes windows that do not exist, and section 4 claims a live avatar that is not shipped. Fix, re-run, re-sign | operator |
| O8 | Rate-limit portrox_payment_ref and collapse its error oracle | build |
| O10 | Backup retention; rotate legacy JWT keys; drop dormant PII tables | build |
| O11 | Measure whether the edge rewrites x-forwarded-for. If the first hop is client-controlled, the limiter is bypassable with rotating emails | build |
| O12 | Advisor lists are truncated without a count (19 findings, 14 shown) | build |
| O13 | too_many_pending is unproven because paid_booking is false; prove it on a scratch site | build |

## Addendum 2026-11-27 (later run) - corrections and closures

- D19 The intake IP is taken from the LAST hop of x-forwarded-for and is used for
  forensics only. MEASURED: with first-hop parsing, three forged headers stored
  203.0.113.7/32, 198.51.100.9/32 and 203.0.113.7/32 - the forgery landed. With
  last-hop parsing all three store one identical address. The edge therefore
  APPENDS the real address; it does not overwrite the header. An earlier audit
  line claiming "the edge overwrites it" was a mechanism claim the probe cannot
  observe, and it was wrong. The gate now asserts invariance, not mechanism.
- D20 Page descriptions are DERIVED from the owner's data: book from
  availability.json, services from services.json titles. No new site.json keys,
  no invented prose, and the snippet cannot drift from what the site enforces.
- D21 twitter:card is summary_large_image only when og:image exists, otherwise
  summary. Declaring a large-image card with no image renders an empty box.
- D22 verify-content measures the HTML-escaped attribute, so its lengths are
  inflated by 4 per ampersand. verify-meta decodes entities and owns the 50-160
  quality contract; verify-content keeps the structural non-empty floor.

Closed here:
- O11 CLOSED. The first hop WAS caller-controlled; the limiter no longer uses any
  IP. Proven by verify-intake (three ceilings, forged headers reset nothing) and
  audit-xff (invariance plus independence).
- O12 CLOSED. Advisor output prints "showing N of M".

New standing rule:
- R11 Write the verdict predicate first, prove every branch is reachable by the
  cases the probe sends, normalise values before comparing, and never assert a
  mechanism that was not observed. Three gates of mine broke this in a row.

## Addendum 2026-11-27 (renderer scope failure)

- R12 The acceptance test for a code change is the program's own output, not a
  static inspection of the source. node --check parses; it cannot resolve an
  identifier or see a scope error. Textual position is not lexical scope.
- Incident: the description helpers were injected inside layout() because the
  anchor line lived there, while the call sites are in renderSite(). Every build
  threw "servicesDesc is not defined". A repair patch then compared line numbers,
  concluded the scope was fine, and printed SKIP. verify-meta compounded it by
  reporting META OK against a dist/ the failed build had wiped.
- Resolution: helpers declared in renderSite beside svc and avail, which the page
  body already renders, so no parallel file loader and no second read. The patch
  is accepted only after a real build emits six pages and the descriptions are
  read back from the artifact. verify-meta now derives the expected page set from
  cfg.nav and fails on a zero-page or partial build.
- D20 status: the derivation decision stands; it is proven only by the build output
  recorded in the release that carries this addendum.
- Known future item: login.html carries a 13-character description. It is not
  rendered while client_auth is false. Enabling the portal will correctly fail the
  50-160 rule until a real description is written.
- Backup naming: use name.bak.N, never name.bak2. .gitignore covers *.bak and
  *.bak.* only, so .bak2 would have been committed by git add -A.

## Addendum 2026-11-27 (noindex social metadata)

- D23 A noindex page is exempt from snippet-length and social-description
  requirements. verify-content established this earlier: "A 404 page must be
  noindex; requiring a meta description there was wrong." verify-meta contradicted
  it and blocked an otherwise green build. Social metadata describes shareable
  content; an error page is neither shared nor indexed. Any such tag that IS
  present must be non-empty, and card/image consistency still applies.
- R13 Before adding a rule to a new gate, check whether an existing gate already
  decided the opposite. A new gate must not silently reverse a recorded decision.
- Ledger synced: ROADMAP carried 19/20-character descriptions, a 168-character
  homepage, 19=12+7 parity and first-hop trust. All four were stale against the
  artifact and are corrected in the same commit that proves them.

## Addendum 2026-11-27 (release ordering: the commit is not the last irreversible act)

- Incident: the suite passed 35 gates, publish pushed gh-pages 54249374, verify-live
  confirmed byte-identity, and the offsite bundle was appended. Then
  end-of-file-fixer modified docs/DECISIONS.md, pre-commit returned non-zero because
  a hook changed a file, and `git commit || exit 1` aborted. Production was left
  AHEAD of version control: a live artifact that no commit described.
- Cause 1 (mine): the release ordered verification before publish but still left the
  commit last. The boundary that matters is the first IRREVERSIBLE action, and
  pushing gh-pages plus appending an immutable offsite bundle are both irreversible.
- Cause 2 (mine): the doc append used rstrip plus a block that already ended in a
  newline plus another newline, which does not guarantee exactly one trailing
  newline. Deterministic form: rstrip('\n') + '\n\n' + block.strip('\n') + '\n'.
- Cause 3 (mine): the failure was silent. `git commit || exit 1` printed no state,
  so the operator could not tell what had shipped.
- D24 Release order is backup, daemon, normalise, suite, inventory, COMMIT, publish,
  live, offsite, PUSH. The only permitted divergence is repo-ahead-of-live.
- D25 Formatting hooks run before the first irreversible action, and the commit
  retries exactly once, and only when the hook reports that it modified files.
- D26 Every release exit path prints committed / published / live / offsite / pushed.
- R14 Enumerate every irreversible action and put all cheap deterministic checks
  before the FIRST of them. "Verify before publish" was a proxy for the real
  property, which is "verify and commit before anything irreversible".

## Addendum 2026-11-27 (derived artifacts and URL-based features)

- D27 A derived artifact committed to git needs a freshness gate. og-card.png is
  generated from profile.json; without a check, editing the headline and
  republishing changes the site text while the share card still advertises the old
  one. scripts/make-og.mjs --check regenerates in memory, writes nothing, compares
  bytes, and runs in the suite before verify-meta. Same drift class as the schema
  mirrors that sync-mirrors exists to protect.
- D28 A URL-based feature needs a fetch gate, not an existence gate. verify-meta
  proved the image was in dist; verify-live never requested it. A 404 on that one
  asset would have left every gate green and every share card blank.
  verify-meta --live fetches each og:image URL, asserts 200 and an image
  content-type, and compares bytes with the build. It runs after publish, beside
  the live artifact gate. A thrown fetch is a NETWORK failure, never evidence that
  something is unpublished - the HTTP 0 lesson.
- R15 For any new gate, name the property in one sentence before writing code.
  If the assertion is a proxy for that property (file exists, line number, syntax
  parses, marker present), replace it with the property or record why the proxy is
  sufficient. Six gates of mine failed this in a row.
- Observed and closed: the gitleaks slowdown (3.23s tree / 15.1s history) was WSL
  I/O contention. The next run measured 142ms / 316ms on the same byte count.

## Addendum 2026-11-27 (what a wiring gate does not prove)

- D29 scripts/verify-ui.mjs is a SYNTAX and SOURCE-PRESENCE gate. It parses the
  emitted script and asserts that ids, tab names and api() calls exist. That is
  real value - it caught a backend shipped with no frontend twice - but it is a
  proxy. It cannot observe a runtime throw, a control hidden by CSS, or a handler
  wired to the wrong function. The property "the Studio works" is proven only by
  a human rendering it and clicking through it, which is docs/LAUNCH.md section 8.
  Recorded under R15 instead of letting 36 green gates imply usability.
- D30 No AI provider key is configured (config.json holds supabase and github
  only), so no visitor data can reach a third party today. Standing condition:
  add a visitor-facing privacy notice BEFORE adding an AI key, because draft
  generation transmits the visitor's name, email and message to the provider.
- Observation: 21 stale .bak files were archived and removed; git status stayed
  empty, proving only ignored files were touched. Nothing was lost - every one is
  a copy of a committed file, recoverable with git show <sha>:<path>.

## Addendum 2026-11-27 (a duplicate of something that already existed)

- D31 The CLI already provided start, stop, restart, status, logs,
  enable-autostart, disable-autostart, build, doctor and help, plus the px alias.
  Nothing was missing. A parallel scripts/portrox-service.mjs was added anyway and
  wrote a COMPETING unit to the same ~/.config/systemd/user/portrox.service path.
  Two writers to one artifact is the drift class sync-mirrors and make-og --check
  exist to prevent. The module is removed; the CLI is the single writer.
- The duplicate's unit also set Environment=PATH unquoted from the interactive
  shell. systemd splits Environment= on spaces, so the value truncated at the first
  Windows path containing a space, and the content changed between shells. The
  CLI's unit sets no PATH and uses absolute paths for node and the CLI, which is
  both simpler and correct.
- R16 When a step's output decides whether a later step should EXIST, do not put
  the later step in the same message. "Run Step 1 alone first" was written twice
  and contradicted by the same paste twice. Reading first is not reading first if
  the write ships in the same breath.
- D32 TMPDIR is inherited from another project (~/veda/.veda/tmp), so Portrox test
  fixtures were created inside a different project's tree. Releases pin
  TMPDIR=/tmp. Both gates cleaned up, so there was no residue, but isolation must
  not depend on an ambient variable owned by someone else.
- Observed, not a defect: the performance advisor fell 19 -> 18 between runs.
  apply-migration already labels it eventually consistent. No schema change.
- Scope: no Windows-side work. The user unit lives in ~/.config/systemd/user,
  which is WSL-internal and required for autostart; nothing outside WSL is touched.

## Addendum 2026-11-28 (autostart detected the wrong mechanism)

- D33 systemdUser() used `systemctl --user is-system-running`, which exits
  NON-ZERO for the state 'degraded'. Degraded means systemd IS running and an
  unrelated user unit failed - here pulseaudio.service, pulseaudio.socket and a
  transtream daphne unit. The CLI therefore reported "WSL without systemd",
  installed a .bashrc hook, and never rewrote the unit, so the removed duplicate's
  unit stayed enabled with its malformed Environment=PATH. Two autostart
  mechanisms were live at once.
- The predicate now runs `systemctl --user show-environment`, which succeeds in
  degraded state and fails only when no user manager is reachable. That is the
  property the branch actually needs. Availability, not health.
- Cleanup verified by output, not by intent: the canonical unit says
  "localhost, dynamic port", carries no Environment=PATH, and no bashrc hook
  remains. The previous turn claimed this was done when it was not.
- R17 A predicate must test the property the branch depends on. "Is the service
  healthy" and "is the service available" are different questions, and conflating
  them silently selects the wrong code path on any machine with an unrelated
  failed unit.

## Addendum 2026-11-28 (a false acceptance record, and a new product request)

- D34 Incident: the section-tick helper flipped all 19 Studio boxes and a sign-off
  was written at e05f575 with no browser opened and 30 required boxes still open.
  The tooling automated RECORDING acceptance without automating its PRECONDITIONS.
  Both are revoked. scripts/verify-acceptance.mjs now refuses a sign-off while any
  non-OPTIONAL box is open, or whose commit is not HEAD. It proves CONSISTENCY
  only; whether a human performed a check is not machine-checkable and the gate
  says so. Unsigned with open boxes is a PASS - unsigned is honest.
- R18 Never automate the recording of a human judgement without automating its
  preconditions. A one-command ticker plus an unconditional sign-off is a footgun
  pointed at the last gate.
- D35 The intake sweep was flaky: three DELETEs x four calls, no retry, and an
  error string with no HTTP status. One transient blip turned a green suite red
  while residue was zero. Now one idempotent IN-list DELETE, retried with backoff
  on transient errors only. Fixture INSERTs are never blindly retried; they sweep
  then retry once, which is idempotent.
- D36 Requested: an AI site-building studio with a Claude-Code-class interaction
  window, AI-generated templates, and inbuilt third-party agent skills.
  Assessment: those skills are markdown instruction packs for a coding agent with
  file tools, a shell and a verify-loop. Portrox's ai-provider is a draft-only chat
  client with none of those, so the packs cannot transplant. Agent behaviour is a
  product, not a plugin. Staged plan recorded: S1 site-row Edit/Pause/Resume/Publish
  (Pause = is_published false, NOT disabling Pages, which verify-github refuses);
  S2 hand-authored template registry; S3 design constraints as GATES (anti-trope,
  contrast, spacing, motion tokens, zero CDN); S4 AI that proposes a diff against
  content/data files and applies only on approval; S5 a sandboxed agent loop.
  Nothing in S1-S5 is started, and none of it blocks v1.
- D37 Third-party agent skills are executable influence over a tool-wielding
  agent. The cited sources are listicles and videos; the repos are unverified.
  If ever adopted: pin a SHA, vendor into the repo, read every line, gate it.
  Never npx skills add at runtime on a machine holding the Supabase PAT and the
  backup key. GSAP would also break the zero-CDN rule unless vendored.

## Addendum 2026-11-29 (asserting the second guard while tripping the first)

- R20 Before asserting a status code or error string, READ THE GUARD ORDER.
  Assert the first guard that actually fires; to reach a later guard, satisfy the
  earlier ones. Four failures of this exact shape: past_slot before
  site_not_published; unknown-site test that sent the real site id;
  is-system-running 'degraded' read as absent; and CSRF-before-session read as
  401 when the correct answer was 403.
- The intake gate now asserts 403 without CSRF - which proves the route EXISTS
  (404 would mean unrouted) and that the CSRF guard covers it - and proves the
  session guard TRANSITIVELY by showing the intake routes sit in the same POST
  block as /api/content/write, which verify-daemon already proves returns 401 with
  a valid token and no session. Position in the chain, not assumption.
- verify-syntax.mjs now runs FIRST and node --checks all 76 modules, so a missing
  bracket names its file in one second instead of crashing a downstream gate after
  a four-minute suite. Registration is parse-checked, not existence-checked.

## Addendum 2026-11-29 (measure the guard, do not infer it from position)

- R21 When a property can be MEASURED, do not infer it from source structure.
  The intake gate proved the session guard "transitively" by comparing indexOf
  positions - and indexOf("req.method === 'GET'") matched the HEALTH route eight
  lines ABOVE the POST block, so the comparison was meaningless. The CSRF token
  is in state.json and verify-daemon already uses it: sending it with no cookie
  observes 401 directly. Two runtime probes per route replaced the whole
  structural argument.
- Fifth failure of one family: past_slot before site_not_published; unknown-site
  probe sent the real id; is-system-running 'degraded' read as absent;
  CSRF-before-session read as 401; and now an ambiguous substring landmark.
  Each was a proxy standing in for a property that was directly observable.
- The gate now FAILS LOUDLY on 200 or 400 with a valid token and no session:
  that would mean the handler ran unauthenticated. 404 means unrouted. Only 401
  is a pass.

## Addendum 2026-12-01 (offsite history destroyed, and the tool said it was preserved)

- D38 Incident: sid200ok/portrox-backups was deleted. The next release printed
  "created PRIVATE repo", then "cloned existing backup repo (history preserved)",
  then "repo now has 1 commits" - down from 43. Forty-three encrypted restore
  points were destroyed and no gate noticed. Account repos fell 28 -> 24.
- The phrase "history preserved" is printed after ANY clone, including a clone of
  a repo created empty seconds earlier. A durability claim must be measured, not
  asserted by the code path that happened to run.
- verify-backup-depth.mjs now remembers the last offsite depth in
  ~/.portrox/backup-depth.json and FAILS on any decrease, and FAILS when offsite
  holds one bundle while many local snapshots exist. It also counts local
  snapshots, because after a loss they are the only deep history.
- Durability is not two copies until BOTH are verified. Local backups survived;
  the offsite copy did not. Never delete the backup repo.
- Inventory reported THIN intro.md (39 words) and GAPS=1, then the release summary
  said RELEASE OK without mentioning it. release.sh now surfaces inventory gaps.
- Open identity inconsistency: seo.title still advertises VoIP and AI while
  profile.headline is now only "Full-Stack Developer". Owner's choice, flagged.

## Addendum 2026-12-01 (correcting the severity, and a sixth proxy error)

- D39 Correction to D38: the CURRENT database was always recoverable offsite. The
  recreated repo holds today's bundle, encrypted under the current key, round trip
  verified. What was destroyed was HISTORICAL restore points, not the current one.
  Local history is intact: 95 snapshots, 6.0 MB, 2026-11-19 through today.
- My first depth gate failed whenever offsite held fewer bundles than local. That
  is count PARITY - a proxy. Offsite never mirrored local (43 commits against ~95
  snapshots). The real properties are CURRENCY (offsite within 26h of the newest
  local snapshot, so the current state is recoverable) and MONOTONICITY (depth
  never decreases). The gate now measures both and reports the gap as a NOTE.
  Sixth instance of substituting a proxy for the property.
- Bundle names use the seal clock, not the snapshot directory name, so the two
  timestamps differ by about a second. They are compared with a tolerance, never
  by string equality.
- The unconditional "history preserved" string is removed from backup-offsite.
  The measured commit count was already printed on a later line; the claim added
  nothing except a falsehood when the repo had just been created empty.
- Decision: do NOT rebuild 95 offsite commits. It costs 95 scrypt derivations and
  95 pushes to restore history that is almost entirely identical 6-7 row
  snapshots. Every future release appends. Spend the effort on retention instead.

## Addendum 2026-12-01 (a backup must be all-or-nothing)

- D40 backup-db read in full. Three holes, all closed by reading everything into
  memory before writing anything: (1) the manifest was written even when a table
  query failed, so a 13-of-14 snapshot became the newest local one, which is what
  backup-offsite ships; (2) an unsafely named table was SKIPped without
  incrementing bad, giving an incomplete snapshot a green BACKUP OK; (3) mkdirSync
  ran before tables were listed, so any early failure left an empty directory.
  Migration versions were also fetched inside a silent catch, so a backup could
  omit the schema it must restore onto. Now any failure writes nothing and exits
  1, proven by running against a nonexistent ref and asserting the directory
  count is unchanged.
- D41 release.sh reported committed=no when the tree was clean and HEAD already
  covered the artifact. That is the exact signature of the live-ahead-of-repo
  incident, so a benign run looked like the failure. Three states now: yes (new
  commit), already (clean tree), no (dirty tree, danger). Push additionally
  refuses a dirty tree, which is the real guard against shipping uncommitted work.

## Addendum 2026-12-01 (a substring is not a capability)

- D42 The no-remote-backup gate did br.includes('push') and failed on FIVE
  occurrences in comments plus one 403 message. There was no push code. The
  directive was already enforced - backup-offsite refused, backup-run had no git
  import, release.sh never invoked the pusher - and only the gate was wrong.
- A substring denylist cannot distinguish code from prose. The gate now asserts a
  POSITIVE ALLOWLIST of capability: imports subset of node:child_process and
  node:path, every spawnSync target is process.execPath, exactly one local script
  is run (backup-db.mjs), and no quoted 'git' or 'push' argv token, no --force, no
  fetch. Comments are irrelevant to that spec.
- It also proves the refusal in backup-offsite precedes the first quoted push
  token, so the guard cannot sit after the thing it guards.
- Seventh instance of a proxy standing in for a directly observable property.
  The pattern is now explicit: prefer a positive allowlist of what code CAN do
  over a denylist of words it contains.

## Addendum 2026-12-01 (a comment is not a call - twice in three turns)

- R22 When scanning source for a forbidden capability, strip comment lines FIRST
  and assert a positive executable shape as well. A negative substring scan over
  raw text matches the comment that explains the prohibition.
- Instance: verify-tool-pins scanned the raw workflow for /api\.github\.com/ and
  failed on the comment saying "github.com release download, NOT api.github.com".
  There was no such call. This is the eighth proxy-for-property error and the
  second comment-tripped denylist in three turns - written two turns AFTER D42
  recorded the rule against it. Recording a rule is not applying it.
- The gate now strips line-leading '#' before negative scans, and positively
  asserts the pinned releases/download/v${V} URL and the literal
  [ "$GOT" = "$V" ] parity check. Rewording the comment would have hidden the
  symptom instead of removing the class.
- Closed by measurement, not assumption: supabase-keepalive has seven consecutive
  successes; its only failure was the first run, fixed nine minutes later, and
  both secrets exist. The concern was worth checking and the answer is green.
- The commit-hook auto-fix was end-of-file-fixer adding a newline to
  .gitleaks-version, confirmed by od -c. Both the workflow (tr -d on read) and the
  gate (whitespace-stripping compare) are unaffected.

## Addendum 2026-12-01 (an unversioned migration, and obsolete acceptance boxes)

- D43 Incident: the live project reports 21 migration versions against 20 local
  files. Version 20261201144317 has no local file, and its timestamp matches a
  Studio bootstrap click. Simultaneously four auth_rls_initplan WARNs appeared on
  sites and site_members, a past-slot booking began writing an orphan submission,
  and paid_booking=true began yielding confirmed instead of pending. The working
  hypothesis is that the unversioned migration re-created portrox_book from an
  older body, undoing book_validate_first and the paid-flag branch. NOT asserted:
  the remote statements and the live prosrc are being read first.
- Both drift gates were fail-open. verify-supabase printed drift as a NOTE, and
  verify-migrations audited local files against the legacy manifest only - it
  never compared against the remote. The README claims supabase/migrations IS the
  applied source of truth; a remote-only migration silently breaks that claim.
- D44 Two acceptance boxes described the REMOTE backup workflow that the owner
  directive removed: a key fingerprint in Studio and a matching password-manager
  entry. Local-only backups need no key, so neither can be true. One was attested
  falsely as a result. That is my error, not the operator's: I left obsolete
  checks in the ledger and asked for an attestation against them. Both boxes are
  replaced with the properties that actually hold now - a second copy on a
  separate device, and a panel that states local-only - and unticked.

## Addendum 2026-12-02 (D43's cause was wrong; the real defect is worse)

- D45 WITHDRAWAL. D43 hypothesised that the unversioned migration re-created
  portrox_book from an older body. It did not. Version 20261201144317 is named
  20261118230000_studio_owner and its statements only alter public.sites: drop
  owner_id not null, add studio_owner, create an index, add a comment. All
  idempotent. No function was touched. I asserted a cause before reading it.
- The duplicate version is bookkeeping, not damage: the /database/migrations
  endpoint assigns its own timestamp instead of honouring the passed version -
  behaviour already documented in applySqlSmart's comment. The same migration is
  therefore recorded twice, once as 'studio_owner' and once with the full filename.
- THE REAL DEFECT, proven: 20261126030000_book_validate_first IS recorded
  server-side, yet the live portrox_book is the ORIGINAL body. One overload,
  body_len 936, past_check_at 424 - the past-slot test sits AFTER the
  portrox_submit call, and status is hardcoded 'confirmed'. So a refused booking
  writes an orphan submission, and paid_booking is ignored. A migration recorded
  as applied whose EFFECT is not live is a worse class than version drift:
  verify-migrations compares version lists and nothing verifies persistence of
  effect.
- Prime suspect, NOT yet confirmed: Bootstrap re-applies portrox_init.sql, which
  contains create or replace function portrox_book with the original body,
  reverting later improvements. applySchema has no already-recorded guard, unlike
  apply-migration.mjs which refuses a recorded version. Reading init first.
- Confirmed UI defects: Details had NO dispatch branch at all, and the About page
  listed the content editor, media library, inbox and intro wizard as unbuilt.
  Both fixed. Publish fails because config-store.gh() and gitEnv() require a
  stored PAT and ignore the adopted system gh session that every terminal release
  uses - two different auth resolvers for one operation.
- Contact canonical is now stjl093@gmail.com by owner decision, across the site
  profile, README, SECURITY and AUTHOR. duck.com is retired.

## Addendum 2026-12-02 (the enforcement was right; the probe assumed the clock)

- D46 verify-availability subtracted exactly one hour from nextValidSlot and
  assumed the result was outside the booking window. nextValidSlot snaps from
  Date.now(), so the anchor is only the FIRST slot of a window at some wall-clock
  times. At others it is mid-window, and anchor-1h is still inside and on-grid -
  a legitimate acceptance the gate reported as a product failure.
- Direct probe settled it: anchor Fri 15:00 IST accepted; 14:00 IST refused with
  outside_availability. The live window logic is identical to the local
  migration's. The product was never wrong here.
- The probe now DERIVES the instant: step back one minute at a time until the
  local time precedes the earliest rule start on a day that HAS a rule, and print
  the chosen instant so the choice is auditable. Tenth instance of substituting an
  assumption for a derivation; the recurring lesson is that a probe must construct
  its precondition, not hope the clock provides it.
- Ledger reconciliation is now name-aware and passes: 20261201144317 is a
  duplicate of 20261118230000_studio_owner.sql, and 20261202050623 of
  20261123220000_media_unique.sql. Both were created by the /database/migrations
  endpoint assigning its own timestamp; the second was created by my own first
  replay. The replay is now transactional and creates none.
