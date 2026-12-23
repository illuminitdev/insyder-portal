# Insyder Feature Specification — v2.1 (Developer Specification)

**Product Engineering — Opportunity Intelligence**  
A seller can map a market, investigate a possible project, plan a conversation, identify the buying group and spot a potential supplier change.

---

## Release 1: Five Required Features (Product Priority Order)

| Priority | P0 Feature | What the release must demonstrate |
| --- | --- | --- |
| **01** | AI Market Intelligence Map | Define a market from an offer, explore companies and save a segment to monitor. |
| **02** | Predictive Opportunity Engine | Combine independent signals, rank potential projects and explain the evidence. |
| **03** | AI Sales Strategist | Generate an editable, sourced account plan with dated actions and discovery questions. |
| **04** | Buying Committee Intelligence | Identify decision roles, map supported relationships and flag missing stakeholders. |
| **05** | Competitor Displacement Intelligence | Track incumbents, distinguish contract facts from clues and surface replacement opportunities. |

### Engineering Sequence
Start with **01** and shared account identity. Build **02** against a repeatable evidence fixture. Start **03** with existing contact profiles. In parallel, build **04** and **05** against the same account and evidence contracts. Connect both to **03** before release testing.

### Scope Decision
- **Defer:** Channel pilot, partner routing, partner portals, funding, deal registration and partner reporting. None is a dependency, test requirement or delivery milestone for this release.
- **Reuse:** Existing Discover, Monitor, Accounts, Contact profiling and Outreach workflows where available.
- **Note:** API paths, scoring rules and operating limits are engineering proposals.

### 06 — AI Tender Intelligence & Proposal Builder (Pages 10–14)
Keep the five P0 priorities above in sequence. **Estimate 06 separately.** From an existing notice or uploaded pack, assess eligibility, draft sourced answers and prepare files for human submission. Shared contracts (Sections 07–08) also apply to 06.

---

## 01 / P0 / AI Market Intelligence Map (Page 2)

A sales manager can turn an offer into a searchable set of accounts and identify where the team has little coverage.

### 01.1 Define and preview a market
- From Discover, enter a website or describe an offer manually. Suggest products, target industries, countries, company sizes and relevant technologies. Users can edit every suggestion before saving.
- Require an offer, geography, industry and size band. Show the estimated research cost before running.
- Combine discovery results, existing accounts and optional CSV rows containing `company`, `domain` and `country`. Resolve by workspace account ID or unique normalised domain. Queue ambiguous subsidiaries for review. Preview additions, duplicates, exclusions and row errors before import.

### 01.2 Explore, filter and act
- **Regional map:** Shade regions by distinct account count. Clicking a region filters every total and row. Keep unlocated accounts in an **Unknown location** group and offer an equivalent keyboard-accessible table.
- **Filter bar:** Combine `industry`, `size`, `territory`, `growth`, `technology`, `incumbent`, `fit`, `customer status` and `activity`. `OR` within a field, `AND` across fields. Preserve selections on return.
- **Coverage:** Show `known accounts`, `high fit`, `monitored`, `active hypotheses` and `untouched high-fit` prospects. High fit requires both fit checks (industry + size). Untouched means no logged sales action.
- **Account list:** Show fit reasons, source freshness, owner and last event. Open an account, save a dynamic segment or send selected eligible IDs to Monitor after cost confirmation.

### 01.3 Estimates and acceptance
- Label counts as **observed coverage**.
- Optional annual potential = `eligible accounts × user-entered annual contract range`. Show currency, assumptions and as-of date. Hide the estimate when inputs are missing.
- Exclude customers and blocked accounts from prospect actions.
- **Acceptance tests:**
  - 100 unique eligible accounts + 5 duplicates yield 100.
  - With 12 missing regions, the map covers 88 and the table covers 100.
  - A £2k–£4k range gives £200k–£400k.
  - Reopening a segment applies the saved filters to current data.

---

## 02 / P0 / Predictive Opportunity Engine (Page 3)

A seller can explain why a project appears in the queue. Release 1 uses transparent rules. The score represents priority, not a purchase probability.

### 02.1 Detect and update (Depends on 01)
- Configure each playbook with an offer, primary and supporting event types (e.g. pair a new facility announcement with network deployment recruitment).
- Require distinct events from **two independent original sources** for the same account in the last **90 days**, inclusive. Ignore future and undated events. Syndicated copies share one origin.
- Maintain one open project per `(workspace, account, offer, playbook)` across overlapping markets. Append evidence, retain revisions and recompute on change and daily. Hold stale projects for review. A dismissed project requires a fresh qualifying pair after dismissal to reopen.

| Score factor | Version 1 rule |
| --- | --- |
| **Fit • 30** | 15 each for matching offer industry and size criteria. Unknown values score zero. |
| **Evidence • 30** | 20 for the qualifying pair and 10 for a third relevant independent source. |
| **Recency • 25** | Newest qualifying event aged 0–14 days earns 25, 15–30 earns 15 and 31–90 earns 5 (UTC calendar dates). |
| **Source • 15** | Add 15 once for buyer-published evidence or an official procurement notice. |

### 02.2 Review and decide
- Show **High (75–100)**, **Standard (50–74)** and **Low (0–49)**. Sort by score, latest event and stable ID.
- Include project rationale, offer, sources, dates, unknowns, contrary evidence, next step and owner. Show amount and buying window only with a basis and an `estimate` or `confirmed` label.
- Reviewer accepts and assigns a seller, requests research or dismisses with a reason. Keep activity events for meetings, buyer confirmation, wins and losses. **No automatic outreach.**
- **Acceptance:** Both fit checks + 2 origins + newest event 20 days old + buyer announcement = **80**. Replacing second source with a reprint removes eligibility. Day 90 qualifies; day 91 does not. Replaying a job creates no duplicate project or cost.

---

## 03 / P0 / AI Sales Strategist (Page 4)

From an accepted opportunity, a seller can build a 30-day engagement plan, edit it and create follow-up tasks without sending any messages.

### 03.1 Generate a plan (Depends on 02)
- Use approved offer, account evidence, permitted notes and existing role hypotheses. Incorporate stakeholder gaps from **04** and incumbent evidence from **05** when available. Missing research must never block a first draft. Display unit estimate and require confirmation before generation.
- **Plan sections:**
  - **Why now:** Summarise project hypothesis, dates and contrary evidence. Link factual claims to accessible evidence IDs.
  - **Who to approach:** Recommend first role and explain why. Use a name only when supported. Show missing decision roles and a way to verify each.
  - **What to offer:** Select matching product, likely objection and response. Cite only approved collateral. Leave case studies blank if none match.
  - **Conversation:** Draft opening, 3 specific discovery questions and proposed next step. Keep budget and timing unknown unless sourced.
  - **30-day plan:** Suggest actions for days 1, 7, 14 and 30 (owner, editable due date, objective, completion condition).

### 03.2 Edit, approve and refresh
- Version drafts with source IDs, model and prompt versions. Validate structured output and show claim-to-source links before approval.
- Seller approves selected actions into existing tasks or opens a draft in Outreach. Record approvals and prevent duplicate task creation.
- Flag changed evidence, contacts and suppliers. Show change summary before regenerating. Preserve user edits and last approved plan. Offer manual editor if generation fails.
- **Acceptance:** Missing contact yields a role and discovery task. Fabricated evidence ID blocks approval. Withdrawn source marks affected section stale. Double-clicking approval creates one task per action and sends zero messages.

---

## 04 / P0 / Buying Committee Intelligence (Page 5)

Show who may influence a purchase, which roles remain unknown and how a seller can verify the decision process.

### 04.1 Build the committee (Depends on 01 & Contact profiling)
- Open from account or specific opportunity. Reuse account contacts; store buying roles against the project. Suggest roles from responsibilities, public sources and permitted meeting notes. Job title alone cannot confirm procurement authority.
- **Components:**
  - **Role coverage:** Start with `economic buyer`, `executive sponsor`, `decision-maker`, `technical evaluator`, `procurement` and `risk reviewer`. Allow custom roles, multiple people per role and several roles per person.
  - **Person detail:** Responsibilities, likely priorities, influence with rationale, last interaction, sources, date and next action (allow unknown influence).
  - **Relationship map:** `reports to`, `influences`, `introduction via` with direction and evidence. Dashed lines for hypotheses, solid lines for confirmed links, plus equivalent list view.
  - **Gaps:** Mark roles `missing`, `suggested`, `confirmed` or `out of scope`. Explain each gap. Create research task or add discovery question to **03**.

### 04.2 Verify or correct
- Seller can confirm, reject or replace a proposed role (capture actor, date, supporting note). Protect human corrections from auto-refresh. Flag conflicting evidence. Archive prior roles on employer change and recalculate coverage.
- **Coverage formula:** `confirmed required roles / in-scope required roles` (`-` for empty denominator). Exclude suppressed contacts from plans, tasks and exports.
- **Acceptance:** 6 required roles, 1 person confirmed in 2 roles + 1 suggested buyer = `2/6 confirmed`. Removing 1 unfilled role from scope = `2/5`. Reject circular reporting lines. Refreshing a rejected suggestion cannot silently restore it.

---

## 05 / P0 / Competitor Displacement Intelligence (Page 6)

A seller can find accounts with evidence of an incumbent supplier and investigate whether there is a credible opening to replace it.

### 05.1 Watchlist and evidence (Depends on 01 & 02)
- Add competitor names, aliases, products and related offers. Resolve ambiguous names manually. Classify each match as `confirmed use`, `possible use`, `historical use` or `rejected`. Allow multiple suppliers per account.
- **Evidence types:**
  - **Contract or award:** Named parties, product, explicit end date, extension clauses. Distinguish end date from confirmed renewal date.
  - **Migration vacancy:** Record possible change; require corroboration before inferring a project. Skill requirement alone cannot confirm current use.
  - **Supplier mention:** Distinguish customer references from comparisons, reseller listings and news mentions. Allow dismissal with preserved reason.
  - **Replacement notice:** Update old relationship to `historical` after review, cancel future reminders, flag affected account strategy.

### 05.2 Search and alerts
- Show distinct accounts per competitor, evidence status, date confidence, upcoming contract events and linked projects. Filter by product, geography, owner and `30`, `90`, `180` or `365` days. Drill down to sources and add account to a saved segment.
- Create one in-app reminder per verified date, event type and lead time. Recheck eligibility before delivery. Estimated, disputed and unknown dates cannot trigger reminders. Feed relevant events into **02** under the same independent-source rules.
- **Acceptance:** Verified end date 75 days away appears in 90-day view and never implies confirmed renewal. Two aliases matching one contract yield one account. Corrected end date cancels old reminder. Single competitor mention produces no replacement project.

---

## 07 / Shared Contracts: Data Model & Permissions (Page 7)

Extend existing entities where possible. Keep account identity stable across all five features and apply workspace scope to every read and write.

- **Market and segment:** `offer_id`, `website`, `reviewed criteria`, `filters`, `version`, `owner_id`, `refresh schedule`, `unit cap`. Reference canonical accounts by membership. Unique `(market, account)` pair.
- **Evidence:** `account_id`, `origin_id`, `publisher`, `URL`, `permitted excerpt`, `event_type`, `event_at`, `fetched_at`, `status`, `revision`. Retain provenance through deduplication.
- **Opportunity:** `account_id`, `offer_id`, `playbook_id`, `stage`, `owner_id`, `score`, `factor breakdown`, `rule version`, `as-of time`, `evidence links`. Store estimates separately from confirmed values.
- **Plan revision:** `opportunity_id`, `source snapshot`, `model`, `prompt version`, `sections`, `approval`, `editor`, `timestamp`. Unique task key per approved action.
- **Committee:** `opportunity_id`, `contact_id`, `role`, `status`, `influence`, `verification note`, `evidence`. Relationship edges carry endpoints, direction and source.
- **Supplier record:** `account_id`, `competitor_id`, `product`, `status`, `date type`, `effective date`, `confidence`, `evidence`. Store aliases separately. Tie reminders to current record version.
- **Audit and usage:** `actor`, `operation`, `target`, `revision`, `request key`, `UTC time`, `reserved and charged units`, `outcome`, `trace ID`. Avoid raw prompts in operational logs.
- **Access & data quality:** Admins configure sources/quotas/access; Managers approve markets/assign work; Researchers propose evidence/roles; Assigned sellers edit plans/verify relationships/log results; Viewers have scoped read access. Separate export permission. Enforce source permissions & opt-outs; invalidate cached results after revocation; generated content cannot issue commands, change permissions or invoke external actions.

---

## 08 / Shared Contracts: API & Job Behaviour (Page 8)

- **Proposed `/v1` routes:**
  - `01`: `POST /markets/preview`, `POST /markets`, `GET /markets/{id}/accounts`
  - `02`: `GET /opportunities`, `POST /opportunities/{id}/reviews`
  - `03`: `POST /opportunities/{id}/plans`, `POST /plans/{id}/approve`
  - `04`: `GET` / `PATCH /opportunities/{id}/committee`
  - `05`: `POST /competitors`, `GET /supplier-events`
- **Consistency, failures & billing:**
  - Async work returns `202` and exposes `GET /jobs/{id}` (`queued | running | complete | partial | failed`).
  - Reserve units atomically before starting; charge completed work once; release unused reservations; preserve last snapshot on timeout.
  - Require idempotency keys on writes; identical retries replay saved result; `409` for stale versions/mismatched payloads, `422` for field errors, `404` for inaccessible records. Retry transient failures with bounded backoff; surface manual retry after 3 failures.

---

## 09 / Release Acceptance Checklist (Page 9)

- **Integrated E2E Test (two isolated workspaces, channel disabled):** UK manufacturing network upgrade offer; buyer facility announcement + recruitment deployment role + incumbent contract ending in 75 days (no confirmed budget or switch intent).
  - `01 Market`: Saved manufacturing filter returns account once; region totals reconcile; excluded customer cannot be added to prospecting.
  - `02 Opportunity`: Fixed-clock scoring opens 1 project with both sources; requires reviewer acceptance before plan generation.
  - `03 Strategy`: Generates 30-day draft with budget unknown + facility rollout question; approval creates only selected tasks.
  - `04 Committee`: Technical evaluator confirmed, economic buyer missing; strategy flags gap and retains edited evaluator on refresh.
  - `05 Competition`: 90-day view includes account once; strategy refreshes with renewal question without claiming switch intent.
  - `Shared controls`: Simulated timeout, repeat submission and revoked access → 1 charge, no duplicate tasks, no cross-workspace leaks.
- **Performance target:** 2,000 accounts & 25 concurrent users → p95 `< 2s` lists, `< 3s` detail views (excluding async research).

---

## 06 / AI Tender Intelligence & Proposal Builder (Pages 10–14 — Estimate Separately)

### Workflow & Intake (06.1 – 06.5)
- Open from **Analyse tender** on an existing Insyder result or upload a private pack (link by workspace, buyer, notice reference, lot; file-hash deduplication). Keep tender intake separate from **02**'s 2-source rule.
- Display buyer, lot, scope, value, currency, term, submission route, clarification deadline, closing time, remaining time (distinguish framework ceiling from expected revenue; link each fact to source page/paragraph/cell).
- Stages: `Discovered`, `Under review`, `Preparing`, `Awaiting approval`, `Approved`, `Submitted`, `Won`, `Lost` (+ `No bid` with reason). Normalise deadlines to UTC; schedule owner reminders 7 days & 24 hours before confirmed deadlines.

### Requirements & Supplier Evidence (06.6 – 06.10)
- Support PDF, DOCX, XLSX, ZIP (type/size/path-traversal checks, no macros, OCR for scanned pages).
- Extract compliance matrix preserving buyer numbering, wording, mandatory status, weights, limits, multi-part checks.
- Store approved supplier evidence (company details, CVs, case studies, certs, insurance, policies, rates, reusable answers) with owner, approval and expiry dates. Mark rows `Met | Unverified | Failed | Not applicable`.
- Immutable pack revisions for amendments: diff vs active pack, mark affected answers stale, revoke affected approvals.

### Bid Suitability & Review (06.11 – 06.14)
- Apply mandatory gates first (`No bid`, `Partner required`, `Conditional bid`).
- Weighted 100-point advisory score: Technical 25, Experience 20, Commercial 15, Compliance 15, Delivery 10, Competition 10, Feasibility 5 (award full/half/zero; show unknown weight separately). Suggest `Bid >= 75`, `Conditional 50–74.99`, `No bid < 50`.

### Authoring, Evaluation & Export (06.15 – 06.22)
- Draft answers linked to approved evidence; mark missing facts `[INPUT REQUIRED]`. Save revisions, diffs, word/char/page limit checks without silent truncation.
- Simulate buyer rubric evaluation per answer (`4/5 at 25% = 20 pts`; never extrapolate partial scores).
- Validate mandatory evidence, placeholders, limits, expiries and human price/signature confirmation before export. Populate buyer DOCX/XLSX templates without breaking protected formulas; generate branded DOCX/PDF + clean ZIP pack. Never auto-sign, email or submit.
- Proposed `/v1/tenders` endpoints: `POST /tenders`, `POST /tenders/{id}/analyse`, `GET/PATCH /requirements/{rid}`, `POST /decisions`, `POST /drafts`, `PATCH /answers/{aid}`, `POST /evaluate`, `POST /approve`, `POST /exports`.
- **Milestones:** Milestone A (Intake through editable draft) and Milestone B (Review & pack automation).
