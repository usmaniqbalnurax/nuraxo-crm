# Nuraxo CRM — Full-Stack Edition

Agentic CRM (Sales, Service & Marketing Clouds) rebuilt as a real full-stack app.
**Innovate. Build. Elevate.**

## Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 (App Router) + React 19 + TypeScript, compact Salesforce Lightning-style UI, Nuraxtech blue / dark grey / white |
| Backend | Next.js API routes (TypeScript) — generic allow-listed CRUD + dashboard, search, setup, AI Command, agent runs, approvals, flows, Web-to-Lead/Case |
| Database | PostgreSQL via Prisma ORM 6 — 46 tables, 62 indexes, SQL migrations in `prisma/migrations/` |
| Agents | Server-side execution against PostgreSQL with read-back verification, parallel runs, delegation, learned rules, approval inbox for sensitive actions |
| Chat/Call | English-only Nuraxo panel (en-US speech recognition + English voices), code-split and lazy-loaded |

CRM data lives **only** in PostgreSQL. `localStorage` is used solely for UI density
preference and the optional user-entered Gemini key (never sent to the database).

## Speed

Optimized for near-instant feel (literal 0 ms over a network/database is physically
impossible — these are the measured numbers):

- Static app shell prerendered; **First Load JS 117 kB**, page chunk 13.8 kB, agent panel code-split.
- Client cache (15 s TTL) + idle prefetch of the main clouds → tab switches render from cache instantly.
- Optimistic create/update/delete; debounced search (220 ms); paginated lists (50/page).
- Service worker caches only immutable static assets + shell HTML; API/mutations are never cached.
- 62 database indexes (foreign keys, status/stage/priority filters, search/sort fields); no N+1
  (relations eager-loaded with `include`, counts via `groupBy`/aggregates).
- List APIs send `Cache-Control: private, max-age=5, stale-while-revalidate=30`.

Measured locally (production build, PGlite PostgreSQL, shared-CPU VM):

| Endpoint | p50 | p95 |
|---|---|---|
| `GET /` page HTML | 4 ms | 27 ms |
| `GET /api/leads` list | 7 ms | 15 ms |
| `GET /api/leads/:id` detail | 5 ms | 6 ms |
| `GET /api/dashboard` | 14 ms | 18 ms |
| `POST /api/leads` create | 10 ms | 16 ms |
| `PATCH /api/leads/:id` update | 11 ms | 16 ms |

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
npm run test:local          # 25 checks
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
- `POST /api/command` — AI Command Center prompt execution
  (create/convert/move/train/delegate/delete-with-approval/automations/reports).
- `POST /api/agents/run` · `POST /api/agents/run-parallel` — agent execution.
- `POST /api/approvals/{id}/decide` — approve/reject; approval executes the stored action.
- `POST /api/flows/{id}/run` — execute a flow, record a FlowRun.
- `POST /api/web-to-lead` · `POST /api/web-to-case` — public website form endpoints.

## Honest limitations

- Integration *sends* (email/WhatsApp/Make/etc.) are logged as `simulated` until real
  provider credentials are connected; no fake "sent" claims.
- Agent reasoning is deterministic server-side logic (scoring, triage, forecast,
  reports, CRUD intents), not a hosted LLM. The optional Gemini key is stored only
  in the user's browser.
- No login/auth layer yet (demo org, single admin user) — add NextAuth/Auth.js
  before exposing real customer data publicly.
