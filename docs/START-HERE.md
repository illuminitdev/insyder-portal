# START HERE — picking up Insyder on a new device

This file is for **Claude Code (or a developer) opening this repo on a new machine**.
Read it first, then do the steps in order.

## 1. Read these, in this order

| File | Why |
|---|---|
| [new-device-setup.md](new-device-setup.md) | Install, `.env` files, run the app, check it works |
| [project-log.md](project-log.md) | Working rules, brand rules, the full change log, what is in progress and what is next |
| [how-it-works.md](how-it-works.md) | What the product does, roles, folder map |
| [tech-and-data.md](tech-and-data.md) | Stack, data, jobs, migrations, tests |
| [exa-research.md](exa-research.md) | How research works |

## 2. Recreate the local-only files (they are not in git)

1. **`CLAUDE.md` in the repo root.** It is gitignored on purpose. Create it from the
   "Conventions / user preferences" and "Change log" sections of [project-log.md](project-log.md)
   (copy them as they are). From then on, append to the change log in `CLAUDE.md` after each change,
   and copy new entries into `docs/project-log.md` before the user switches devices again.
2. **Claude memory.** Save this as a feedback memory on the new device:
   *Order of work for new features: discuss → plan → build. While the user is still discussing,
   only answer and analyse — no code edits, no new files. Plan only when asked; code only after the plan is agreed.*
3. **`backend/.env` and `frontend/.env`.** Never in git. See [new-device-setup.md](new-device-setup.md#3-env-files)
   for every variable. Ask the user for the secret values; do not invent new `AUTH_SECRET` /
   `SECRETS_ENCRYPTION_KEY` values (see the warning there).

## 3. Then tell the user

- which `.env` values are still missing,
- whether `npm run dev` (backend) and `npm run dev` (frontend) start,
- what the next planned work is (see "Current status / next" in [project-log.md](project-log.md)),

and wait for their instructions (discuss → plan → build).
