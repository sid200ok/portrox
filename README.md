<div align="center">

# Portrox

**Self-hostable portfolio engine.** A private local Studio renders fully static
sites and publishes them to GitHub Pages, backed by Supabase.

[![Sponsor](https://img.shields.io/badge/Sponsor-%E2%9D%A4-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/sid200ok)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Live](https://img.shields.io/badge/live-sid200ok.github.io-22d3ee)](https://sid200ok.github.io)
[![Node](https://img.shields.io/badge/node-20%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-success)](package.json)

[Free forever](#free-forever-and-self-hostable) ·
[Sponsor](https://github.com/sponsors/sid200ok) ·
[Live example](https://sid200ok.github.io) ·
[Deployment help](#optional-hands-on-deployment-help-paid) ·
[Security](SECURITY.md) ·
[Credits](CREDITS.md)

</div>

---

## Free, forever, and self-hostable

**Portrox is completely free to use.** Install it on your own machine and every
feature is yours — no account, no licence key, no telemetry, no paid tier, no
feature gates, no crippled "community edition". There is nothing to unlock.

The only money involved is what **Supabase and GitHub charge you directly** for
their own services, and both have free tiers that run this project end to end.
Portrox never sits between you and them, and never takes a cut.

### An honest note about installation

I have tried my best to make Portrox installable on any system: **zero runtime
npm dependencies, zero CDN assets, no Docker requirement, no fixed ports**, and a
`doctor` command that tells you exactly what is missing.

But I am one person, and **I have not been able to test this on every operating
system, distribution, shell or hardware combination.** It is developed and
verified on Linux under WSL2 with Node 24. macOS and native Windows are
**untested by me** — they may work, they may not, and I will not claim otherwise.

If it does not install cleanly on your machine, **that is a gap in my testing, not
a fault in yours.** Please open an issue with your OS, Node version and the exact
error text. I will help, and I will fix what I can.

---

## What it is

| Layer | Where it runs | Up when your laptop is off? |
|---|---|---|
| Public website | GitHub Pages, HTTPS | **Yes, 24x7** |
| Backend API (Postgres, RLS, intake RPC) | Supabase cloud | **Yes** |
| Portrox Studio (authoring) | `127.0.0.1:<kernel-assigned port>` | only while editing |

Supabase does **not** host websites. Publishing pushes static files to GitHub.
The Studio never binds a public interface and never uses a fixed port.

## Install

```
git clone https://github.com/sid200ok/portrox.git
cd portrox
npm install
node packages/cli/portrox.mjs doctor
node packages/cli/portrox.mjs start
```

`start` prints the exact local URL. `npm link` optionally puts `portrox` on PATH.

## All configuration happens in the Studio

Portrox **never reads a `.env` file**. Everything is entered in the UI and written
to `~/.portrox/config.json` (mode `0600`, directory `0700`).

### Settings -> Supabase account
Paste a **personal access token** (`sbp_...`). One account token drives many
projects. The Studio loads your organisations and projects, fetches the
**publishable** key, and bootstraps the schema. Secret/service keys are rejected
and never enter a rendered bundle.

There is **no email/password sign-in**. Ownership is recorded as `studio_owner`;
`sites.owner_id` stays NULL unless you later link a Supabase Auth user. Auth
signup and anonymous sign-in are **disabled** — there is no client portal yet.

### Settings -> GitHub
Paste a PAT with `repo` + `workflow`, **or** click *Use my WSL gh session* to
adopt an existing `gh auth login`. `gh` is the transport for every GitHub call.
Pushes authenticate by probing token / `gh` credential helper / SSH, in that
order, and **never prompt**.

## Create and publish

In **Studio**: create a site, bind a Supabase project, then **Register** and
**Publish**. Publishing renders, pushes an orphan `gh-pages`, switches Pages to
legacy branch deploy, requests a build, polls until it builds **the exact commit
pushed**, and marks the site live.

Terminal mirror of every step: [`docs/UI-TO-TERMINAL.md`](docs/UI-TO-TERMINAL.md).

## Templates

A template is a **validated token set**, not a fork of the renderer. One layout,
one stylesheet, many palettes — so a template is data you can create, import,
inspect and switch.

```
node scripts/template.mjs list                  # catalogue + worst text contrast
node scripts/template-preview.mjs               # contact sheet, real stylesheet
node scripts/template-wizard.mjs                # four questions -> a palette
node scripts/template-import.mjs style.css      # extract from CSS/HTML/JSON
node scripts/template.mjs apply paper           # write + rebuild
node scripts/template.mjs revert                # back to legacy theme fields
```

**Every palette is contrast-gated.** Body text must reach WCAG AA 4.5:1 and UI
edges 3:1, measured on the **resolved** tokens — the ones the page actually
renders, not the ones a file claims. A template that would produce unreadable
text is refused before it is written. Raw CSS in a template is refused outright:
a `css` string would allow `@import` to an external origin.

## GitHub Pages reality

One account has exactly one `{account}.github.io` user site.

| Mode | URL | Limit |
|---|---|---|
| `user` | `account.github.io` | 1 per account |
| `project` | `account.github.io/repo` | unlimited |
| `org` | `org.github.io` | 1 per org |
| `custom` | your domain | unlimited (needs DNS) |

GitHub's own `pages-build-deployment` workflow **builds** a legacy site and is
never disabled. Competing Actions deployers are disabled, with every decision
logged.

## Commands

```
portrox start | stop | restart | status | logs | doctor
portrox build <site> | --all
portrox enable-autostart | disable-autostart

node scripts/publish-site.mjs        # register + render + push + Pages + build
node scripts/inventory.mjs           # is the portfolio actually filled in?
node scripts/backup-db.mjs           # logical backup, 0600, gitignored
node scripts/restore-db.mjs          # prove restorability in a scratch schema
node scripts/backup-retention.mjs    # prune plan; --apply needs a typed confirm
node scripts/audit-db.mjs            # grants, RLS, a FUTURE booking
node scripts/audit-xff.mjs           # client-header trust surface
bash scripts/verify-all.sh           # every gate, in order
bash scripts/release.sh "message"    # backup -> gates -> publish -> commit
```

`release.sh` refuses to commit unless the whole suite is green.

## Database

`supabase/migrations/` is the applied source of truth and is **immutable** once
applied. `packages/database/migrations/` is a **generated mirror**;
`scripts/sync-mirrors.mjs` owns the mapping and `preflight` fails on drift.

- `anon` has **no table write grant anywhere**. `portrox_submit()` and
  `portrox_book()` are the only intake doors: rate-limited, honeypot-checked.
- Booking validates the slot **before** writing, so a refused request leaves no
  orphan row. Availability windows, the time grid, duration and the pending-hold
  cap are enforced in the database, not in the page.
- Every authenticated write policy is guarded by
  `portrox_private.portrox_is_member(site_id)` or `sites.owner_id = auth.uid()`.
  `site_members` requires **ownership**, not self-identity.
- RLS helper functions live in `portrox_private`, which PostgREST does not
  expose, so they are not callable as RPC.
- Unused legacy tables are **deny-all**: RLS enabled, zero client grants, zero
  policies. Advisor lints on them are informational.
- Public reads are gated on `sites.is_published`.
- Deleting a submission cascades to its appointment, so a cancelled lead frees
  the slot instead of blocking it forever.

## Security

- Studio binds `127.0.0.1` only; the kernel assigns the port each start.
- Every write needs a valid `Host`, a loopback `Origin` when present, and a
  per-run CSRF token. Sessions are HttpOnly, SameSite=Strict.
- Passwords and recovery answers are scrypt-hashed. Rotation status derives from
  the **password**, never the username.
- `portrox stop` verifies `/proc/<pid>/cmdline` before signalling. Never `pkill`.
- Secrets travel in the **environment**; SQL travels on **stdin**. Never argv.
- `gh` endpoints are deny-by-default allowlisted. An endpoint starting with `-`
  is refused. Destructive calls need a typed confirmation; the API console
  refuses DELETE outright.
- `bash scripts/audit-secrets.sh` runs a positive control, then tree, then full
  history, and fails closed if there is nothing to scan. The scanner version is
  pinned from the local binary so CI and your machine run the same one.

Disclosure policy: [`SECURITY.md`](SECURITY.md).

## Backups

`backup-db.mjs` writes per-table JSON plus a manifest of row counts and migration
versions into `backups/` — `0700`/`0600`, gitignored, contains PII. It is
**all-or-nothing**: every table is read into memory first, and nothing touches
disk unless all of them and the migration list succeed.

`restore-db.mjs` clones each table into a scratch schema, loads the JSON via
`json_populate_recordset`, compares counts, and drops the schema. Production is
never written.

**Backups are local only. Nothing is pushed to GitHub.** `backup-offsite.mjs`
refuses every invocation except `--decrypt`, and the Studio's *Back up now* runs
the local snapshot only. This is enforced at one choke point and gated: the code
cannot push, no backup artifact is tracked, and none exists in git history.

> **Durability is ONE COPY.** `backups/` lives on the same disk as the Studio.
> Losing this machine loses every backup. For a second copy, copy `backups/` to
> an external drive, another machine over SSH, or object storage — yourself.
> Every release summary says so.

## Platform limits

- Supabase Free: **2 active projects**, paused after 1 week idle. A keepalive
  workflow queries `system_pages` twice weekly. Extra sites can share one project
  (`mode: shared`) with `site_id` + RLS isolation.
- GitHub disables scheduled workflows after 60 days of repo inactivity; any push
  re-enables them.
- Do **not** drop indexes because the advisor reports `unused_index` on a
  low-traffic database.

## Disclaimers

**No warranty.** Portrox is licensed under the Apache License 2.0 and provided
"as is", without warranty of any kind. See [`LICENSE`](LICENSE) and
[`NOTICE`](NOTICE). You run it at your own risk.

**You are the operator.** Portrox is a tool, not a hosted service. If you publish
a site with it, **you** are the data controller for everything that site
collects. Contact submissions and bookings contain names, email addresses and
message bodies — personal data. You are responsible for your own privacy notice,
lawful basis, retention period, deletion requests, and any GDPR / DPDP / CCPA
obligations that apply to you. Nothing in this repository is legal advice.

**Your credentials, your blast radius.** A Supabase personal access token can
create and delete projects across your whole account. A GitHub PAT with `repo`
and `workflow` can rewrite repositories and run CI. Portrox stores them locally
at `0600` and never transmits them anywhere except the vendor that issued them,
but it cannot protect a machine that is already compromised. Prefer
**scoped, short-lived tokens** and rotate them.

**Not affiliated.** Portrox is an independent project. It is not affiliated with,
endorsed by, or sponsored by Supabase, GitHub, Microsoft, the Node.js project,
the PostgreSQL Global Development Group, or any other vendor named here. All
trademarks belong to their owners. See [`CREDITS.md`](CREDITS.md).

**Free-tier behaviour is the vendor's, not ours.** Project pausing, project
count limits, scheduled-workflow disabling, and API rate limits are imposed by
Supabase and GitHub and can change without notice.

**Content is yours.** The sample portfolio content in `sites/` describes the
author. Replace it with your own before publishing. Do not publish someone
else's resume, contact details, or photographs.

## Credits

Portrox stands on other people's work. Full attributions and licences:
[`CREDITS.md`](CREDITS.md). The short version:

| Provider | What it gives Portrox |
|---|---|
| [Node.js](https://nodejs.org) | the runtime — `node:crypto`, `node:fs`, `node:http`, `node:child_process` |
| [Supabase](https://supabase.com) | Postgres, PostgREST, GoTrue, Management API |
| [PostgreSQL](https://www.postgresql.org) | the database, RLS, `json_populate_recordset` |
| [GitHub Pages](https://pages.github.com) | static hosting and TLS |
| [GitHub CLI (`gh`)](https://cli.github.com) | the entire GitHub transport, including sealed-box secret encryption |
| [Git](https://git-scm.com) | orphan-branch publishing |
| [gitleaks](https://github.com/gitleaks/gitleaks) | secret scanning of tree and history |
| [pre-commit](https://pre-commit.com) + [pre-commit-hooks](https://github.com/pre-commit/pre-commit-hooks) | commit hygiene |
| [Supabase CLI](https://supabase.com/docs/guides/cli) | migration tooling used during development |
| [Shields.io](https://shields.io) | the badges above |

**Zero runtime npm dependencies. Zero CDN assets.** The rendered site loads no
third-party scripts, fonts, or stylesheets. `supabase` appears only as a
**devDependency** for CLI tooling.

## Support the project

If Portrox saves you time, sponsoring keeps it maintained.

<a href="https://github.com/sponsors/sid200ok">
  <img src="https://img.shields.io/badge/Sponsor%20on%20GitHub-%E2%9D%A4-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="Sponsor sid200ok on GitHub">
</a>

The Sponsor button at the top of this repository is driven by
[`.github/FUNDING.yml`](.github/FUNDING.yml).

---

## Optional: hands-on deployment help (paid)

If you want Portrox running on your computer but are not confident doing it
yourself, I offer **forward deployment assistance** — I do the install with you
and hand over a working, verified system.

**This is a payment for my time, not for the software.** The code stays
Apache-2.0 and free whether or not you ever pay. Declining changes nothing about
your rights.

### What is included

- A live session (screen share) where I install and configure Portrox on your machine
- Node 20+ setup, repository clone, `npm install`, and `portrox doctor` until it is clean
- Supabase project creation, personal access token entry, publishable-key fetch and schema bootstrap — **you** create the tokens; I never ask for or store them
- GitHub authentication via your own PAT or an existing `gh auth login`, and the first successful publish to your `gh-pages`
- Verification that the site is actually live: the pages return 200, the share card is fetchable, the contact form and booking RPC accept a real submission, and the full gate suite is green on your machine
- A short handover: how to start, stop, check status, read logs, back up, restore and recover
- Follow-up questions about that installation for 14 days

### What is not included

- I cannot approve your Supabase or GitHub account, raise your free-tier limits, or grant project capacity
- I do not sell, rent, share or provide API keys, PATs or tokens — you use your own
- I cannot guarantee Supabase's or GitHub's free tiers stay free, or that their APIs never change
- No uptime SLA, no 24/7 support, no guarantee of a fix for upstream bugs
- Not a substitute for Supabase's or GitHub's own support
- Custom design work, content writing, or building features that do not exist yet

### Price

| Region | Price | Channel |
|---|---|---|
| India | **₹2,999.99** | UPI |
| International | **US $35.99** | Stripe · Payoneer · direct SWIFT |
| International (EUR) | **€33.99** | Stripe · Payoneer · direct SWIFT |

- UPI ID: _not yet published — email or open an issue and I will send it._
- Card link (Stripe): _not yet published — email or open an issue and I will send it._
- Payoneer and direct SWIFT details are shared on request.

### Cannot pay, but want to use Portrox?

**Please still reach out.** I would rather this be useful than unpaid-and-unused.
Two options, and I am open to others:

1. **Pay what you can.** Tell me what is realistic for you. There is no minimum
   and no judgement — students and people in lower-income regions especially.
2. **Help spread the word instead.** Star the repository, and share it on your
   social platforms — X/Twitter, LinkedIn, Reddit, YouTube, Discord, your blog,
   your college or dev group. A genuine post about what you built with it is
   worth more to this project than the fee.

Either way, **the software is yours under Apache-2.0 regardless.**

### How to reach me

- Email: stjl093@gmail.com
- Or open a GitHub issue titled `Deployment help` and describe your OS and what you tried.
- Please **never** paste API keys, tokens, PATs or config contents into an issue or email.

---

## Status

Built and gated: CLI, Studio, UI-only credentials, renderer, publish pipeline,
content editor with validate/format/form mode, media library, inbox triage,
guided intro wizard, templates with import/wizard/preview, booking windows and
intake ceilings enforced in the database, secret scanning locally and in CI,
fail-closed local backups with proven restore.

Not built yet: paid-booking verification and automated email, client portal,
multi-format content file creation, video media, and the agent-style AI chat
studio.

---

## About the author

**Siddhant Kumar** — Full-Stack Developer, VoIP & Telephony Engineer, AI Developer.
Bihar, India. Open to global remote roles, up to 40 hrs/week.

[Full background, experience, projects and certifications](AUTHOR.md) · [Portfolio](https://sid200ok.github.io) · [LinkedIn](https://www.linkedin.com/in/sid200ok/) · [Email](mailto:stjl093@gmail.com)

---

<div align="center">

**If Portrox is useful to you, [sponsor it](https://github.com/sponsors/sid200ok).**

Apache-2.0 © Siddhant Kumar

</div>
