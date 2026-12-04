# New device setup

## 1. What you need

- Node.js 24 (the old device ran v24.12.0) and npm
- Git, with access to `https://github.com/Silamsai/insyder-portal` (work happens on branch `dev`; `main` is for PRs)
- The secret values for `backend/.env` (from the user — they are not in git)
- Optional: Neon MCP / Neon CLI logged in to the user's Neon account (the old device used the Neon MCP to run SQL)

## 2. Get the code

```bash
git clone https://github.com/Silamsai/insyder-portal.git
cd insyder-portal
git checkout dev
cd backend && npm install
cd ../frontend && npm install
```

## 3. .env files

The database is a **cloud Neon Postgres** database, so the new device uses the **same** database as
the old one. All migrations up to `0030` are already applied there and the platform admin
(`admin@insyder.com`) already exists. Do **not** re-seed.

### backend/.env

| Variable | What it is | Notes |
|---|---|---|
| `DATABASE_URL` | Neon pooled connection string | host contains `-pooler` |
| `DATABASE_URL_UNPOOLED` | Neon direct connection string | same URL with `-pooler` removed from the host |
| `AUTH_SECRET` | signs session cookies + OAuth state | **copy the old value** — a new one logs everyone out |
| `SECRETS_ENCRYPTION_KEY` | encrypts stored secrets (CRM tokens, mailbox credentials) | **must be the old value** — a new one makes every stored mailbox/CRM credential unreadable |
| `FRONTEND_ORIGIN` | `http://localhost:3000` locally | CORS |
| `PORT` | `4000` | |
| `NODE_ENV` | `development` locally | `production` for secure cookies |
| `EXA_API_KEY` | Exa research | user-supplied |
| `DEMO_INTAKE_KEY` | shared secret with the marketing site (demo requests, sign-ups) | same value as the marketing site |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | billing | billing is hidden for demos (`PLANS_ENFORCED` off) |
| `RESEND_API_KEY`, `EMAIL_FROM` | system emails (login details after sign-up) | `RESEND_API_KEY` was still empty |
| `MARKETING_SITE_URL`, `PORTAL_PUBLIC_URL` | links in emails / Stripe redirects | |
| `API_PUBLIC_URL` | public URL of this API | needed for mailbox OAuth callbacks |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | "Connect Gmail" in Settings → Email | empty → option shows "Not set up on this server" |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | "Connect Outlook" in Settings → Email | same |
| `PLANS_ENFORCED` | optional, `true` turns plan limits on | default off |
| `WORKER_POLL_SECONDS`, `MONITOR_DAILY_TIME_UTC` | optional job timing | defaults 10 s / 03:30 |

The full list with defaults is in `backend/src/config/env.ts`.

### frontend/.env

| Variable | Value locally |
|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` |
| `NEXT_PUBLIC_MARKETING_URL` | the marketing site URL ("Sign up" on the login page) |
| `NEXT_PUBLIC_SHOW_PLANS` | optional, `true` shows Plan & billing (default hidden) |

**Safe way to move secrets:** copy the two `.env` files through a password manager or an encrypted
note — never commit them, never paste them into a chat or issue.

## 4. Run it

```bash
cd backend && npm run dev      # API on :4000 + worker in one process (src/dev.ts)
cd frontend && npm run dev     # web on :3000
```

Check: `http://localhost:4000/health` should report the database and research as configured.
Sign in at `http://localhost:3000` with the platform admin.

## 5. Tests

```bash
cd backend && npm test         # unit tests (vitest)
```

Gate tests (`npm run test:gates`) need `TEST_DATABASE_URL` pointing at a throwaway Neon branch,
never the real database.

## 6. Migrations

New migrations go in `backend/src/db/migrations/NNNN_name.sql` with a row in `meta/_journal.json`,
then `npm run db:migrate`. The Neon DB is on the free plan and sleeps when idle; if the local pg
connection times out, the old device applied migration 0028 through the Neon MCP (`run_sql`) and
inserted the drizzle journal row by hand.

## 7. Things that only existed on the old device

- `C:\Users\svpku\SignalApp` — the app Insyder was cloned from. Not needed to run Insyder.
- `outbound-engine_6` — a reference project for the email-sequence feature. Ask the user if it is needed.
- The marketing site is a separate repo/Vercel project (pricing, demo and sign-up forms).
