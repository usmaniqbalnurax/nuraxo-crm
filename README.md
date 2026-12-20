# Nuraxo CRM — Full-Stack Edition

Agentic CRM (Sales, Service & Marketing Clouds) rebuilt as a real full-stack app.
**Innovate. Build. Elevate.**

## Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 (App Router) + React 19 + TypeScript, premium Nuraxtech theme (navy/blue gradients, dark grey, white cards) over clean Salesforce Lightning-style layout |
| Backend | Next.js API routes (TypeScript) — generic allow-listed CRUD + dashboard, search, setup, AI Command, agent runs, approvals, flows, Web-to-Lead/Case |
| Database | PostgreSQL via Prisma ORM 6 — 46 tables, 62 indexes, SQL migrations in `prisma/migrations/` |
| Agents | Async per-agent sessions (queue + live step log), parallel across agents, pretrained Gemini brain (optional key) over a deterministic verified executor, A-to-Z retrieval training (45 entries / 30 modules), feedback rules, approvals, 45-task self-test |
| Auth & plans | Login-first, scrypt-hashed passwords, httpOnly DB sessions, registration with Basic $25 / Standard $100 / Premium $195 per user/month billed annually (USD, Salesforce-comparable; plan selection only, no card charged), plan gates on agents/clouds |
| Chat/Call | English-only Nuraxo panel (en-US speech recognition + English voices), code-split and lazy-loaded |

CRM data lives **only** in PostgreSQL. `localStorage` is used solely for UI density
preference and the optional user-entered Gemini key (never sent to the database).

## Speed

Optimized for near-instant feel (literal 0 ms over a network/database is physically
impossible — these are the measured numbers):

- Static app shell prerendered; **First Load JS ~123 kB**, agent panel code-split.
- Client cache (15 s TTL) + idle prefetch of the main clouds → tab switches render from cache instantly.
- Optimistic create/update/delete; debounced search (220 ms); paginated lists (50/page).
- Service worker caches only immutable static assets + shell HTML; API/mutations are never cached.
- 62 database indexes (foreign keys, status/stage/priority filters, search/sort fields); no N+1
  (relations eager-loaded with `include`, counts via `groupBy`/aggregates).
- List APIs send `Cache-Control: private, max-age=5, stale-while-revalidate=30`.

Measured locally (production build, PGlite PostgreSQL, shared-CPU VM):

| Endpoint | p50 | p95 |
|---|---|---|
| `GET /` page HTML | 4 ms | 25 ms |
| `GET /api/leads` list | 11 ms | 12 ms |
| `GET /api/leads/:id` detail | 8 ms | 9 ms |
| `GET /api/dashboard` | 21 ms | 29 ms |
| `POST /api/leads` create | 13 ms | 17 ms |
| `PATCH /api/leads/:id` update | 15 ms | 20 ms |

(20 Dec 2026 revamp run; see test output for current measured timings and pass counts.)

On Vercel + Neon (same region), expect roughly +20–80 ms network/DB latency per API call;
cached tab switches and optimistic updates still feel instant.

## Run locally

```bash
npm install
cp .env.example .env        # set DATABASE_URL to your PostgreSQL
npm run db:setup            # prisma migrate deploy + seed demo org
npm run dev                 # http://localhost:3000
```

No PostgreSQL handy? The test suite boots an embedded PostgreSQL (PGlite),
runs migrations + seed, starts the production build, and verifies CRUD,
agents, approvals, Web-to-Lead/Case, timing, and restart persistence:

```bash
npm run build
npm run test:local          # 49 checks
```

## Deploy free: Neon PostgreSQL + Vercel

1. **Create the free database (the one step only the account owner can do):**
   sign in at [neon.tech](https://neon.tech) (free plan), create a project
   (e.g. `nuraxo-crm`, region closest to your Vercel region), and copy two
   connection strings from the dashboard:
   - **Pooled** connection (host contains `-pooler`) → used by the app at runtime.
   - **Direct** connection → used once for migrations/seed.
2. **Create tables + seed data** (from your computer, once):
   ```bash
   DATABASE_URL="<DIRECT connection string>" npm run db:setup
   ```
3. **Deploy on Vercel (Hobby/free):** import this folder/repo, framework preset
   *Next.js*, build command stays `npm run build` (it runs `prisma generate` first).
4. **Environment variable in Vercel:** `DATABASE_URL` = the **pooled** Neon string,
   with pooling parameters appended, e.g.
   `postgresql://…-pooler.…/neondb?sslmode=require&connection_limit=5&pool_timeout=20`
   (Neon's pooler is PgBouncer in transaction mode — ideal for serverless).
5. Deploy, open the URL, and check `/api/health` returns
   `{"ok":true,"database":"postgresql",…}`.

Keep the database region and Vercel function region the same for lowest latency.
Never commit a real `DATABASE_URL`; `.env` is git-ignored and `.env.example`
contains placeholders only.

## API overview

- `GET/POST /api/{resource}` and `GET/PATCH/DELETE /api/{resource}/{id}` —
  leads, accounts, contacts, opportunities, cases, campaigns, tasks, knowledge,
  segments, journeys, agents, flows, users, profiles, roles, permission-sets,
  groups, integrations, templates, approvals, approval-processes, prompt-history,
  audit, activities, agent-runs, flow-runs, setup-items, web-submissions,
  custom-objects, validation-rules, dashboards, notes.
  Supports `?q=`, field filters (e.g. `?status=New`), `?page=&limit=`.
  Mutations return a read-back `verified` flag and write an audit log row.
- `GET /api/dashboard` · `GET /api/search?q=` · `GET /api/setup` · `GET /api/health`
- `POST /api/auth/login|register|logout`, `GET /api/auth/me`, `GET /api/plans` —
  login-first auth + Basic/Standard/Premium plans. All other APIs require a session
  except health and Web-to-Lead/Case.
- `POST /api/command` — AI Command Center prompt execution
  (create/convert/move/train/delegate/delete-with-approval/automations/reports).
- `POST /api/agents/run` · `POST /api/agents/run-parallel` — queue agent tasks (202,
  live step log via `GET /api/agents/runs`); `POST /api/agents/self-test` — 45-task
  measured self-test (labelled self-test, records cleaned up).
- `POST /api/approvals/{id}/decide` — approve/reject; approval executes the stored action.
- `POST /api/flows/{id}/run` — execute a flow, record a FlowRun.
- `POST /api/web-to-lead` · `POST /api/web-to-case` — public website form endpoints.
- Salesforce-style working: `GET /api/notifications`, `GET /api/global-search`,
  `GET/POST /api/chatter` (record feed/comments/notes), `POST /api/bulk`
  (mass update; mass delete via approvals), `GET /api/reports` (filtered charts),
  `GET/POST /api/campaign-members`, `POST /api/lead-convert`,
  `POST /api/plan-request` (approval, no payment), `POST /api/integration-test`
  (labelled simulated), `POST /api/admin-users`, `GET/PATCH /api/auth/profile`,
  `POST /api/auth/change-password`. Every UI button is wired to a real action
  or explains why it is disabled (see hidden_files/button-audit.md).

## Honest limitations

- Integration *sends* (email/WhatsApp/Make/etc.) are logged as `simulated` until real
  provider credentials are connected; no fake "sent" claims.
- Agent brain: pretrained Gemini (gemini-2.5-flash) parses tasks when a key is
  available (server `GEMINI_API_KEY` env or the user's browser-stored key, never
  stored server-side); execution + verification is deterministic server logic.
  No fine-tuning: training = retrieval over the A-to-Z curriculum + per-agent
  feedback rules, measured by the 45-task self-test (30/30 on 20 Dec 2026).
- Agent queue is in-process: a serverless cold start can strand a queued/running
  run (visible in run history, no auto-resume yet).
- Auth is real (scrypt + DB sessions) but has no rate limiting, email
  verification or password reset yet; add those before real customer data.
- Plans record the chosen tier and enforce feature gates; no payment processing.
