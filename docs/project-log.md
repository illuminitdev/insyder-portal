# Project log (portable copy of the local CLAUDE.md)

`CLAUDE.md` in the repo root is gitignored, so it does not travel between devices. This file is its
copy in git. On a new device, recreate `CLAUDE.md` from the two sections "Conventions / user
preferences" and "Change log" below (see [START-HERE.md](START-HERE.md)). Before switching devices
again, copy the newest change-log entries back here and push.

Last synced: 2026-12-03.

## Current status / next

- Branch `dev`. Email phases 1 and 2 (mailboxes, send one email, reply sync) are built and their
  migrations **0029 and 0030 are already applied** to the Neon database.
- **Next planned work: Outreach email phase 3 — sequences** (steps + intervals, sending window, stop on
  reply, unsubscribe link). Then phase 4 (review / personalise before send). Follow discuss → plan → build:
  talk it through with the user first, agree a plan, then code.
- Not set up yet: `RESEND_API_KEY` (system emails). Google / Microsoft OAuth apps for mailboxes depend on
  the user's credentials in `backend/.env`.
- Plans / pricing / limits are built but hidden for demos (`NEXT_PUBLIC_SHOW_PLANS`, `PLANS_ENFORCED` off).
- README still says "Insyder never sends emails" and lists email sending as not in Phase 1 — out of date
  since email phases 1–2.

## Working preferences (also save as Claude memory on the new device)

- **Discuss → plan → build.** For a new feature, first only answer and analyse (no code edits, no new
  files). Make a plan only when the user asks. Code only after the plan is agreed.
- Commit or push only when the user asks.

## Conventions / user preferences
- This file is local-only. Do not commit or push it.
- After each change, append a short entry to the change log below.
- Same tech as SignalApp: Next.js 15 + Tailwind 4 frontend, Express + Drizzle + Neon (Postgres) backend,
  pg-boss worker, Exa research. Keep it that way.
- Numeric columns in report tables: center the numbers under their column headings.
- Brand colours: navy primary `--brand` #0D1B2A, teal accent `--accent` #7FD3CB / `--brand-active` #0E6B67,
  cream canvas #F5F2EA. Red only for real danger states (`--danger`: failed, rejected, overdue, errors, delete).
  Never reintroduce `--red*` tokens. Fonts: Geist (body), Schibsted Grotesk (headings, wordmark).

## Change log
- 2026-11-23 — Created Insyder as a clone of `C:\Users\svpku\SignalApp` (same pages, flow, roles,
  backend, migrations 0000–0022). Copied without `.git`, `.env`, `.neon`, build output, CLAUDE.md.
  - Brand: "SignalApp" → "Insyder" everywhere; storage keys `signal:`/`signalapp:` → `insyder:`; cookie
    `insyder_session`; service names `insyder-api` / `insyder-backend` / `insyder-jobs`; HKDF salt
    `insyder` (`backend/src/utils/secrets.ts`). "signal" as a product word (buying signal) is unchanged.
  - Theme (`frontend/src/app/globals.css`): `--red*` → `--brand*` (+ `--accent`, `--danger`), plum/blush
    tokens and gradients → navy/teal/cream; Tailwind `rose-*` → `brand-*` scale (Badge "red" tone kept).
    Recolour done by a one-off script over 73 files.
  - Logo: `components/common/InsyderLogo.tsx` (InsyderMark / InsyderTile / InsyderWordmark) from the
    Insyder site SVG; used in AppShell, PlatformShell, login, report PDF header; favicon `app/icon.svg`.
  - Fonts via next/font in `app/layout.tsx` (Geist, Geist Mono, Schibsted Grotesk).
  - Env: `backend/.env` has fresh AUTH_SECRET + SECRETS_ENCRYPTION_KEY; DATABASE_URL and EXA_API_KEY empty.
  - NOT done yet (waiting for the user's Neon URL): `npm run db:migrate`, then
    `npm run db:seed-platform-admin` / `npm run db:seed` for the first admin. Database starts empty (no users).
- 2026-11-23 — Neon DB connected (`backend/.env`, pooled + direct URL derived by dropping `-pooler`).
  All 23 migrations applied (38 tables). Platform admin created via `npm run db:seed-platform-admin`
  (admin@insyder.com). No tenants, workspaces or other users yet. Exa key still empty.
- 2026-11-23 — Left sidebar (AppShell + PlatformShell) now dark navy `#132538` like the Insyder site app
  mock: light text `#C3CED9`, icons `#8FA2B5`, active item `#223D50` with white text + teal `#7FD3CB` icon,
  wordmark white, cards `bg-white/[0.06]`. Dropdowns opening from the sidebar stay white. Colours only.
- 2026-11-23 — EXA_API_KEY added to `backend/.env` (user-supplied); /health reports research configured.
- 2026-11-24 — Tenant admin can rename workspaces: "Rename" (pencil) button on each card in
  `[portal]/workspaces/page.tsx` opens a modal; new `PATCH /v1/workspaces/:id/company/workspaces/:targetId`
  in `backend/src/routes/v1/companyWorkspaces.ts` (tenant-scoped, audit `workspace.renamed`);
  client `renameCompanyWorkspace` in `lib/api/companyWorkspaces.ts`. Switcher refreshes after save.
- 2026-11-24 — Cut Neon awake time so the DB can sleep when idle (free-plan quota / HTTP 402).
  pg-boss `schedule: false`, maintenance every 6 h; workers poll every 3 h when idle and are woken by
  `wakeWorkers()` after every send (`jobs/queue.ts`), fast poll (WORKER_POLL_SECONDS, default 10 s) for
  30 min after activity. Monitors run once at startup + daily at MONITOR_DAILY_TIME_UTC (default 03:30)
  via `jobs/dailySchedule.ts`; `isMonitorDue` has a 3 h grace. Stale-run sweep only while active.
  Standalone `worker.ts` keeps polling at one rate. `npm run dev` = `src/dev.ts` (API + worker in one
  process). Frontend: `hooks/useActiveInterval.ts` used for the 60 s polls in AttentionBell,
  PlatformBell, PlatformShell (only while tab visible + user input in last 15 min).
- 2026-11-25 — Role Analysis: stakeholder brief (role hypothesis) now has an "Interests & upcoming events"
  section. Exa agent schema/prompt in `providers/research/exaBriefAgent.ts` gets `interestsAndEvents`
  (visibility, interests, upcomingEvents, recentAppearances, conversationHooks); prompt includes today's date.
  Parser `interestsAndEventsFromOutput` keeps only events with a name, YYYY-MM(-DD) date, source URL and a
  date not in the past; sorted by date. Field is optional in `StakeholderBriefContent` (old briefs lack it).
  UI section 4 in `[portal]/accounts/stakeholder/page.tsx`; later sections renumber only when it shows.
  No migration (content is JSON). Same 2 research units per brief.
- 2026-11-25 — Fix: research filed unrelated companies under one account (e.g. "Charles Simon Associates").
  Cause: Exa gave a LinkedIn page as a small company's website → domain `linkedin.com` → every later
  result with a LinkedIn "website" matched that account by domain. `utils/normalize.ts` now has
  `SHARED_PLATFORM_DOMAINS` / `isSharedPlatformDomain` / `companyDomain` (LinkedIn, social, data providers,
  registries); used in `parseSubject` (`ownWebsite`), webset rows, researchRun grouping, lookalikes,
  list dedupe and monitor matching. Such results now match by company name (flagged for review).
- 2026-11-25 — Archive / delete accounts. Migration 0023 (applied): `accounts.archived_at/_by`,
  `deleted_at/_by`; also clears shared-platform domains from accounts + account_identities.
  `POST /v1/workspaces/:ws/accounts/:id/archive {archived}` (cap `import`), `DELETE .../accounts/:id`
  (cap `manage_settings`, soft delete, cancels open tasks). `accountScope` + `assertAccountInWorkspace`
  hide deleted; list hides archived unless `?archived=only`; pipeline, export, workspace/platform counts,
  role reports, monitor matching skip them. Research still matches archived/deleted by domain/name and
  skips them (`skippedDismissed`) so dismissed companies don't come back; queued run on a deleted account
  is cancelled + refunded. UI: watchlist "Show: Active/Archived" filter + Archive/Restore in the
  selection bar; account detail "…" menu Archive/Restore + Delete (confirm modal), archived banner.
- 2026-11-25 — Settings → Offer & targeting: "Your company profile" card is compact once a website is
  analysed (title + "Website: <link>", buttons "View details" / "Analyse again"). The summary, suggestions
  and Apply list open only via "View details" and close again after Apply (`CompanyProfileCard.tsx`).
- 2026-11-25 — Company profile card opens its details automatically when an analysis started on the page finishes (running → done); otherwise compact.
- 2026-11-25 — White label colours (per workspace, tenant admin only). Migration 0024 (applied):
  `workspaces.branding_json` ({primary, accent, sidebar}). `services/branding.ts` validates hex + contrast
  with white (primary/accent ≥ 4.5, sidebar ≥ 7). `GET/PUT /v1/workspaces/:ws/settings/branding`
  (GET any member; PUT cap `manage_settings`; `branding: null` resets). Frontend: `lib/branding.ts`
  (`useWorkspaceBranding` in AppShell sets CSS vars on <html>, cached in localStorage, removed on unmount,
  so PlatformShell/login keep Insyder colours); page `[portal]/settings/branding` (pickers, live preview,
  reset); nav item in the admin portal only. globals.css: brand-50…700 utilities and `.app-sidebar` now
  read variables (`--brand-200`, `--brand-700`, `--sidebar-bg`, `--sidebar-active`); AppShell's hard-coded
  sidebar teal/active colours now use `var(--accent)` / `var(--sidebar-active)`.
- 2026-11-25 — Branding preview shows every valid hex as picked (even ones too light to save); only half-typed values fall back to Insyder colours.
- 2026-11-25 — Branding now also covers the former hard-coded colours in the workspace app: `#4f46c8` →
  `var(--link)`, `#f8f7fd` → `var(--soft)`, `#c9c4f0` → `var(--link-200)`, watchlist gradient end →
  `var(--brand-active)`, feed `bg-[#0D1B2A]` → `var(--brand)`, user avatar gradient → `--brand-active`/
  `--avatar-to` (defaults in globals.css keep the old values; branding maps them from the accent).
  Not changed on purpose: login page, platform console/PlatformShell, Insyder logo tile. Branding preview
  is taller (min 430px) with full menu, KPI tiles, badges, a soft tile with a link and both button styles.
- 2026-11-25 — Branding: automatic text colour. Any hex is allowed now (server only checks the format).
  `lib/branding.ts` computes `--on-brand` / `--on-accent` / `--on-gradient` (white or #0d1b2a, whichever
  reads better), `--brand-text` and `--link`/`--brand-active` (colour darkened until ≥ 4.5:1 on white), and
  light/dark menu sets (`--sidebar-text/-muted/-strong/-accent/-hover/-card/-border`). Defaults in
  globals.css keep the old look. A one-off script switched `text-white` on brand/accent backgrounds to
  these vars and `text-[var(--brand)]`/`text-brand`/`text-[var(--navy)]` to `--brand-text` across the
  workspace app (not login/platform/logo); AppShell menu text, icons and white/x overlays use the sidebar
  vars; Button primary uses `--on-gradient`. Branding preview back to compact (230px), drawn with the real
  vars, and a note shows when a colour is light ("text on it will be black").
- 2026-11-25 — Branding: the active left-menu item is drawn in the accent colour (`--sidebar-active`), with automatic white/black text and icon (`--sidebar-active-text`, `--sidebar-active-icon`); defaults keep #223d50 + white text + teal icon. Preview matches.
- 2026-11-25 — Accounts watchlist: removed the duplicate top-right tier switch (All tiers / Tier 1 only / Tier 2); the tabs above the search box (All accounts / Tier 1 / Tier 2 / …) remain the only tier filter.
- 2026-11-25 — Accounts watchlist header: "Import accounts" and "Add target account" now side by side in one row, same height and text size.
- 2026-11-25 — Ported from SignalApp (its accounts features Insyder lacked): company overview + playbook per account.
  Migration 0025 (applied): `accounts.company_summary`, `accounts.playbook_template_key` (+ index).
  Research (`researchRun.ts`): Exa Answer writes a one-sentence "Company overview" (single-account runs and
  discovered leads) only when the account has none, so typed/imported summaries are kept; the run's playbook is
  set on new accounts and on researched accounts without one. Accounts list infers a missing playbook from the
  latest research run and filters by `?playbookTemplateKey=` (or `unassigned`). Create account takes
  `companySummary`/`playbookTemplateKey`; new `PATCH /v1/workspaces/:ws/accounts/:id` (cap `import`). CSV import
  maps summary/description/about and playbook/campaign columns. UI: Company overview box in the account hero and
  on each watchlist card, playbook fact/badges, overview line in AccountTable; watchlist "Flat / By playbook" view
  (collapsible groups, expand/collapse all, select all in a playbook); Add account form has summary + playbook.
  Account workflow: SignalApp's "Sales decision" step fix (`partToGroup(key, skipReview)`). Not ported on purpose:
  SignalApp's top-right tier switch (removed earlier). All colours use Insyder/branding vars.
- 2026-11-25 — Account page hero (`AccountHero` in `AccountOverview.tsx`) redesigned: name, website, status
  pills and company overview at full width; a footer row under a divider holds the facts (inline) on the left
  and CRM status + the action buttons on the right, side by side (buttons `whitespace-nowrap`, smaller).
  Section tabs (`components/ui/SubNav.tsx`, e.g. Watchlist & imports / Pipeline / …) now sit in a white
  tab-bar container with pill tabs; the active tab is brand-filled. On pages that aren't a tab (account
  detail, qualification, stakeholder) the tab you came from stays highlighted (sessionStorage), else the first.
- 2026-11-25 — Account page: removed the "Share" (copy link) button next to the breadcrumb. "Copy link to this account" stays in the hero's "…" menu.
- 2026-11-25 — Collapsible left menu on desktop (all workspace portals via AppShell + platform console via
  PlatformShell). Close icon (PanelLeftClose) top-right of the sidebar; when closed the sidebar slides away, the
  content takes the full width (main drops its 1500px cap on lg) and the header shows an open icon
  (PanelLeftOpen) + small logo. State in `hooks/useSidebarCollapsed.ts` (localStorage `insyder:sidebar-collapsed`,
  shared across portals and tabs). Mobile drawer unchanged. Overview page no longer caps itself at 1240px.
- 2026-11-25 — Platform console sidebar: removed the "Scope: All companies" card; the menu now starts right under the logo (nav mt-2).
- 2026-11-26 — Settings → Plan & billing (`[portal]/settings/billing/page.tsx`) restyled, look only: Current plan card
  (wider, 3/5) shows name + price, status badge, renew date only when known, and 4 "included" tiles (research units,
  users, workspaces, monitors); Usage card meters are teal, amber from 80 %, "Limit reached" note when full, plus a
  link to Settings → Usage. Plan cards: current plan has a teal border + "Your plan" tag, larger price, divider, round
  check icons; while online payment is off the grey disabled buttons are replaced by "Your current plan" /
  "Contact Insyder to switch", and the payment note sits as a chip next to the "Plans" heading. No API changes.
- 2026-11-26 — Plan & billing redesigned again as stacked cards (like the user's reference): Plan (name, status,
  £/mo, inclusions, renew or "Cancelled, active until …", "Adjust plan" opens a Modal with the 3 plans), Payment
  (card brand/last4/expiry, "Manage in Stripe", "Update card", "Cancel plan" / "Keep my plan"), Included usage
  table (research units / users / workspaces, used · included · %, numbers centred, period dates) and Invoices
  table (date, description, status, amount, View → Stripe hosted invoice). Backend: `GET /v1/workspaces/:ws/billing`
  now also returns `research {used,max,periodStart}`; new `GET .../billing/details` (`billingDetails` in
  services/billing.ts: Stripe invoices, card, cancelAt; empty when Stripe isn't set up, `error` if Stripe fails);
  `POST .../billing/portal` takes optional `{flow: "cancel" | "payment_method"}` (Stripe portal flow_data).
  Cancelling happens in the Stripe Customer Portal (must be enabled in the Stripe dashboard); the existing
  `customer.subscription.updated/deleted` webhooks sync the status. No migration.
- 2026-11-26 — Plans + Stripe billing + paid sign-up from the marketing site (NOT yet migrated/committed).
  - Plans in `backend/src/services/plans.ts` (single source; keep marketing `frontend/src/components/plans.ts` in step):
    Starter $20 (100 units, 1 workspace, 4 users, weekly monitors), Growth $40 (250, 3, 10, weekly+monthly),
    Enterprise $60 (500, 6, 20, daily+weekly). USD per company per month. No feature locks.
  - Migration `0027_add_plans_and_billing.sql`: tenants.plan / billing_status / stripe ids / current_period_end
    (existing tenants → starter + active) and new `signups` table. Schema `db/schema/billing.ts`.
  - Limits enforced in grantMembership (users), provisionWorkspace (workspaces), monitors create/update (cadence),
    reserveResearchBudget (billing must be active → 402 billing_inactive). setTenantPlan sets quota + snaps monitors.
  - Flow: marketing /plans → /plans/checkout form → its /api/signup → POST /v1/intake/signups (DEMO_INTAKE_KEY)
    → Stripe Checkout → webhook POST /v1/stripe/webhook (raw body) → provisionTenant (temp password,
    mustChangePassword) → Resend email (`services/email.ts`). Success page polls /v1/intake/signups/status.
  - Routes `routes/v1/billing.ts`: GET /v1/plans, /v1/workspaces/:id/plan, /billing, POST /billing/change-plan,
    /billing/portal. Platform: PATCH tenant plan/billingStatus, POST /resend-login, MRR in overview.
  - Env (backend/.env placeholders added): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY, EMAIL_FROM,
    MARKETING_SITE_URL, PORTAL_PUBLIC_URL. Stripe prices are created on first use via lookup keys.
  - Frontend: Settings → Plan & billing (`[portal]/settings/billing`), usePlan hook limits monitor cadence pickers,
    Platform company cards/detail show plan + status, PlanBillingPanel (set plan, resend login), MRR tile.
- 2026-11-26 — Marketing "Plans" renamed to "Pricing": Stripe success/cancel URLs now /pricing/success and /pricing/checkout.
  Login page "Sign up" links to NEXT_PUBLIC_MARKETING_URL/pricing (frontend/.env) instead of the request-access form.
- 2026-11-26 — Starter monitors changed to monthly only (was weekly): PLANS.starter.monitorCadenceHours = [720]; marketing plans.ts says "Monthly".

- 2026-11-27: Plans, pricing and plan limits HIDDEN for demos (nothing removed). Frontend switch `NEXT_PUBLIC_SHOW_PLANS` (src/lib/features.ts, default off) hides Settings → Plan & billing (page 404s), the platform PlanBillingPanel, revenue tile and plan row on company cards, and plan-locked monitor frequencies; login "Sign up" points to the marketing /demo. Backend `PLANS_ENFORCED` (default off) makes assertCanAddWorkspace/assertCanAddUser/assertCadenceAllowed/assertBillingActive no-ops and defaultCadence = weekly. Set both to "true" to unhide. Marketing site has the matching `NEXT_PUBLIC_SHOW_PRICING`.
- 2026-11-27: Platform console: removed the "PLATFORM" pill (PageHeader eyebrow) from every platform page (overview, companies, workspaces, users, access requests, demo requests, settings) and reduced PlatformShell main top padding (sm:pt-4, lg:pt-5) so titles sit higher.
- 2026-11-27: Accounts watchlist header: "Import accounts" + "Add target account" now sit on the right of the title block from lg up (was xl), vertically centred.
- 2026-11-27: Company profile card shows the company logo instead of the globe. New `backend/src/services/siteLogo.ts` (`findSiteLogo`): reads the home page <link rel=apple-touch-icon/icon> (best size first), meta og:logo, else /favicon.ico; stores only the URL as `logoUrl` in `offers.company_profile_json` (no migration, nothing downloaded/stored). SSRF guard: http(s) only, ports 80/443, rejects localhost/private/link-local IPs (DNS checked each redirect hop), max 3 redirects, 8 s timeout, 512 KB HTML. Runs when an analysis completes; profiles analysed earlier get it once on the next load (no research units; null saved when none found). Frontend `components/common/SiteLogo.tsx` (white round tile, globe while missing or if the image fails), used in `CompanyProfileCard.tsx`.
- 2026-11-27: Account logos + clickable domain. Watchlist card domain is now a link (new tab). Migration 0028 (applied via Neon MCP with its drizzle journal row, since the local pg connection timed out): `accounts.logo_url`, `logo_domain`, `logo_checked_at`. `services/accountLogos.ts`: `kickAccountLogos(workspaceId)` runs in-process in the background (one run per workspace, 20 per batch, 5 parallel, max 200 per run) using `findSiteLogo(https://<domain>)`; started by GET accounts list / account brief when an account needs a check (domain never checked or changed; no logo found → retry after 30 days); never wakes Neon on its own. `visibleLogo` only returns a logo found for the current domain. Frontend `components/accounts/AccountLogo.tsx` (white tile with logo, initials fallback on missing/error) on watchlist cards and the account hero. Same for every role/workspace since it is account data. Logos appear from the next load after the lookup.
- 2026-11-27: Research finds missing company websites + drops tender/job titles. `services/companyWebsite.ts`: `findCompanyDomain(name, country)` (new optional provider method `findCompanyWebsites`, Exa search category "company", 5 results) accepts a candidate only if the domain is made of the company name words (leftover ≤ 3 chars, 5-letter prefixes for long words) or its initials; `looksLikeNotACompany` flags tender/procurement/RFP/job-ad titles and names > 90 chars / 12 words. `researchRun.ts`: discovery skips such names (`skippedNotCompany`), looks up websites for up to 25 domainless leads (5 parallel) before overviews/contacts; single-account research looks one up when the account has none. `attachFoundDomain` never gives a domain already on another account in the workspace. No research units charged (like overviews). One-off `src/db/backfillAccountWebsites.ts [--apply]` ran: 8 accounts got websites (Spaulding → spauldingrehab.org, Siemens Mobility → mobility.siemens.com, …); the "Selection of Implementation Support Agency…" tender account was only listed, not changed. Tests `companyWebsite.test.ts`.
- 2026-11-27: Hard-deleted (user request) the tender "account" acc_xgagAfKRyqzf4i0ZzY5R0 ("Selection of Implementation Support Agency…") from Neon with its briefs, drafts, tasks, qualification+facts, signals, contact, evidence, decisions. Its 3 research_runs kept with account_id = null so provider_usage history stays; sources rows kept (shared table); audit_events untouched.
- 2026-11-27 — Outreach email, PHASE 1: mailboxes (Settings → Email, tenant admin, new capability `manage_mailboxes`).
  Migration 0029 (applied): `mailboxes` table (provider google|microsoft|smtp, email, encrypted credential, status
  active|needs_reconnect|paused, daily limit, timezone + sending hours/days, signature, sync_cursor for phase 2).
  Providers in `providers/email/`: Google (Gmail API, scopes gmail.send + gmail.readonly), Microsoft (Graph, Mail.Send +
  Mail.ReadWrite, immutable ids), SMTP via nodemailer + IMAP login check via imapflow (production blocks private hosts).
  `services/mailboxes.ts`: signed 10-min OAuth state (HMAC AUTH_SECRET), public callback
  `GET /v1/mailboxes/oauth/:provider/callback` redirects back to the portal with `mailbox_connected`/`mailbox_error`;
  reconnect = same address upserts the credential and keeps settings; token refresh + `needs_reconnect` on invalid_grant;
  `sendFromMailbox()` is the one send path for later phases. Routes `routes/v1/mailboxes.ts` (list, oauth/start, smtp,
  PATCH, test, DELETE). Frontend `[portal]/settings/email` + `components/settings/MailboxesCard.tsx`, nav "Email".
  Env (empty → that option shows "Not set up on this server"): API_PUBLIC_URL, GOOGLE_CLIENT_ID/SECRET,
  MICROSOFT_CLIENT_ID/SECRET. Next: phase 2 (send one email + reply sync), phase 3 (sequences), phase 4 (review/personalise).
- 2026-11-27 — Outreach email, PHASE 2: send one email to a lead + replies on the lead.
  Migration 0030 (applied): `email_messages` (direction out|in, kind email|reply|auto_reply|bounce, status
  sent|replied|bounced|received, account/contact/mailbox/draft/parent ids, thread id, Message-ID, body + snippet,
  sent_by_user_id null = inbound or sent from the user's own inbox) + `mailboxes.last_synced_at`.
  Send: `services/emails.ts` `sendEmail()` — new email to a contact, an APPROVED email draft (its text, {{first_name}}
  filled), or a reply in a thread (same mailbox, Gmail threadId / Graph createReply / In-Reply-To+References).
  Blocks: suppression list (address, domain, account), paused/needs-reconnect mailbox, daily limit (counted from local
  midnight in the mailbox timezone, `utils/localTime.ts`), leftover {{placeholders}}. Cap `drafts`. Manual sends ignore
  the sending window (that's for sequences). Routes `routes/v1/emails.ts`: GET/POST `/v1/accounts/:id/emails`,
  POST `/v1/workspaces/:ws/mailboxes/:id/sync` ("Check for replies now", admin).
  Reply sync: `services/emailSync.ts` — Gmail history API (cursor historyId, set before first send; falls back to the
  tracked threads), Graph messages since ISO time (headers first, body only for our threads), IMAP UIDs
  ("validity:uid") with headers first. Only messages in threads Insyder started are stored; unrelated inbox mail is
  never read in. Matching: thread id → In-Reply-To/References → (bounces) quoted Message-ID / recipient. Bounce →
  parent "bounced" + suppression (source "bounce"); out-of-office = auto_reply (doesn't count as replied).
  Parsing `providers/email/parse.ts` (mailparser; stripQuoted for snippets). Job `jobs/emailQueue.ts` "email-sync"
  (pg-boss policy stately, singletonKey = mailbox): every 15 min for 2 days after the mailbox last sent, hourly to
  14 days, then stops; NOT `tracked` so it doesn't switch on fast polling (Neon can still sleep between checks);
  resumed at worker start. Bell: "email_replies" group (sender or account owner), kind `email_reply`.
  Frontend: account tab "Emails" (`components/email/EmailPanel.tsx`, threads + status + Reply, count in tab),
  `ComposeEmailModal.tsx` (new / approved draft / reply), DraftEditor "Send email" on approved email drafts,
  Settings → Email shows sent today, replies checked, "Check for replies". "Insyder never sends" copy updated.
  Next: phase 3 (sequences: steps + intervals, sending window, stop on reply, unsubscribe link).
- 2026-12-03 — Handover docs for working from another device: `docs/START-HERE.md` (what a new device / Claude reads
  first), `docs/new-device-setup.md` (install, every .env variable, run, tests, migrations), `docs/project-log.md`
  (portable copy of this file + current status/next + working preferences). README links START-HERE.
  Keep `docs/project-log.md` in step with this change log before switching devices.
- 2026-12-17 — Contact + Inbox (in-app only, nothing is emailed). Migration 0031 (applied 2026-12-17 with `npm run db:migrate`
  in backend): `support_tickets`, `support_messages`. Members write to their tenant admin; tenant admins (and workspaces
  without one) to the platform admin. `services/support.ts`, `routes/v1/support.ts` (`/v1/workspaces/:ws/support…`,
  `/v1/platform/support…`). Tenant admin can forward to the platform admin, whose replies show as "Insyder team".
  Login "Reset password" now files a request (`POST /v1/auth/password-help`, same answer for unknown emails, one open
  request per person); the admin issues a temporary password from the inbox (shown once, must be changed at login).
  UI: Contact in the account menu, Profile and Settings (`[portal]/settings/contact`); Inbox in the admin portal
  (`[portal]/inbox`) and platform (`/platform/inbox`), unread counts in the menu, bell groups `support_inbox` /
  `support_replies`. Shared components in `components/support/`. Tests: `src/test/support.test.ts` (needs TEST_DATABASE_URL).
- 2026-12-31 — Unified Playbook selection across Market Map, Account Monitors, and Account Research + updated `(i)` info banners:
  - Backend: `POST /v1/markets/:id/monitor` and `sendMarketAccountsToMonitor` accept `templateKey` and forward it to `createMonitorFromAccounts`.
  - Backend: `POST /v1/workspaces/:workspaceId/research-runs/batch` accepts `playbookVersionId` and promotes `market_map` accounts to `source: "discovery"` (so they appear in Watchlist).
  - Frontend: Added Playbook selector (defaulting to workspace active playbook) + **Research** batch action on Market Map (`discover/markets/page.tsx`), Playbook selector on `MonitorAccountsModal.tsx` (passing `templateKey`), and Playbook selector on single-account research (`accounts/detail/page.tsx`).
  - Frontend: Updated `(i)` info banners on the 5 intelligence pages (`markets`, `opportunities`, `committee`, `plan`, `competitors`) and synced `docs/how-it-works.md`, `docs/exa-research.md`, and `docs/tech-and-data.md` (leaving `docs/feature-spec-v2.1.md` untouched).
