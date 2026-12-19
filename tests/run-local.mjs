// End-to-end local test: real PostgreSQL (PGlite) + Prisma migrations + seed
// + production Next.js server + API smoke tests + timing + restart persistence.
// Usage: npm run build && node tests/run-local.mjs
import { spawn, execSync } from "node:child_process";
import { rmSync } from "node:fs";

const PG_PORT = 55432;
const APP_PORT = 3100;
const DB_URL = `postgresql://postgres:postgres@127.0.0.1:${PG_PORT}/postgres?connection_limit=1`;
const BASE = `http://127.0.0.1:${APP_PORT}`;
let passed = 0;
const failures = [];

function check(name, cond, extra = "") {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startProc(cmd, args, env = {}) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  p.stdout.on("data", () => {});
  p.stderr.on("data", (d) => process.stderr.write(`[proc] ${d}`));
  return p;
}
async function waitFor(url, label, timeoutMs = 150000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return Date.now() - start;
      if ((Date.now() - start) % 15000 < 350) console.log(`  …waiting for ${label}: HTTP ${r.status}`);
    } catch {}
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
async function api(path, opts = {}) {
  const t0 = performance.now();
  const res = await fetch(`${BASE}${path}`, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) } });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, ms: performance.now() - t0 };
}
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });
function pct(sorted, p) { return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]; }
async function timeIt(label, n, fn) {
  const times = [];
  for (let i = 0; i < n; i++) times.push(await fn(i));
  times.sort((a, b) => a - b);
  const out = { label, n, p50: Math.round(pct(times, 50)), p95: Math.round(pct(times, 95)), min: Math.round(times[0]) };
  console.log(`  ⏱ ${label}: p50 ${out.p50}ms · p95 ${out.p95}ms · min ${out.min}ms (n=${n})`);
  return out;
}

let pg, app;
async function startPg() {
  pg = startProc("node", ["scripts/pglite-server.mjs", ".test-pgdata", String(PG_PORT)]);
  await sleep(2500);
}
async function startApp() {
  app = startProc("./node_modules/.bin/next", ["start", "-p", String(APP_PORT)], { DATABASE_URL: DB_URL, DATABASE_URL_UNPOOLED: DB_URL });
  return waitFor(`${BASE}/api/health`, "next server");
}
async function stop(proc) {
  if (!proc) return;
  try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch {} }
  await sleep(1500);
  try { process.kill(-proc.pid, "SIGKILL"); } catch {}
  await sleep(500);
}

try {
  console.log("== Fresh PostgreSQL (PGlite) + migrations + seed ==");
  rmSync(".test-pgdata", { recursive: true, force: true });
  await startPg();
  execSync("./node_modules/.bin/prisma migrate deploy", { env: { ...process.env, DATABASE_URL: DB_URL, DATABASE_URL_UNPOOLED: DB_URL }, stdio: "pipe" });
  console.log("  ✓ prisma migrate deploy applied");
  const seedOut = execSync("./node_modules/.bin/tsx prisma/seed.ts", { env: { ...process.env, DATABASE_URL: DB_URL, DATABASE_URL_UNPOOLED: DB_URL } }).toString();
  check("seed completed", seedOut.includes("Seed complete"), seedOut.slice(-200));

  console.log("== Production server ==");
  const bootMs = await startApp();
  console.log(`  server ready in ${bootMs}ms`);

  const health = await api("/api/health");
  check("health ok + postgresql", health.json.ok === true && health.json.database === "postgresql");
  check("seeded leads = 10", health.json.leads === 10, JSON.stringify(health.json));
  check("seeded agents = 6", health.json.agents === 6);

  const dash = await api("/api/dashboard");
  check("dashboard pipeline > 0", dash.json.kpis.pipeline > 0);
  check("dashboard hot leads = 4", dash.json.kpis.hotLeads === 4, JSON.stringify(dash.json.kpis));

  const leads = await api("/api/leads?limit=50");
  check("list leads", leads.json.total === 10 && leads.json.data[0].code.startsWith("LD-"));
  const sarah = leads.json.data.find((l) => l.code === "LD-1001");
  const detail = await api(`/api/leads/${sarah.id}`);
  check("lead detail by id", detail.json.data.name === "Sarah Mitchell");

  const created = await post("/api/leads", { name: "Persistence Test", company: "Restart Proof Ltd", email: "persist@test.example", rating: "Hot", score: 99, ownerName: "Usman Iqbal" });
  check("create lead 201 + verified read-back", created.status === 201 && created.json.verified === true);
  const persistCode = created.json.data.code;

  const updated = await api(`/api/leads/${created.json.data.id}`, { method: "PATCH", body: JSON.stringify({ status: "Qualified" }) });
  check("update lead verified", updated.json.data.status === "Qualified" && updated.json.verified === true);

  const search = await api("/api/search?q=Sarah");
  check("global search finds Sarah", search.json.data.some((h) => h.label.includes("Sarah")));

  const cmd = await post("/api/command", { prompt: "Create lead Command Test at Command Co" });
  check("command create lead", cmd.json.intent === "create_lead" && cmd.json.verification.verified === true, JSON.stringify(cmd.json));

  const forecast = await post("/api/command", { prompt: "Forecast the pipeline" });
  check("command forecast", /pipeline/i.test(forecast.json.result), forecast.json.result);

  const qualify = await post("/api/agents/run", { agent: "AG-2", task: "Qualify hot leads" });
  check("agent run completes + verification", qualify.json.data.status === "completed" && qualify.json.data.verification.hotLeads >= 4, JSON.stringify(qualify.json.data?.verification));

  const parallel = await post("/api/agents/run-parallel", {
    items: [
      { agent: "AG-1", task: "Forecast the pipeline" },
      { agent: "AG-3", task: "Triage urgent cases" },
      { agent: "AG-5", task: "Campaign performance report" },
    ],
  });
  check("3 agents in parallel complete", parallel.json.data?.length === 3 && parallel.json.data.every((r) => r.status === "completed"), JSON.stringify(parallel.json).slice(0, 300));

  const delCmd = await post("/api/command", { prompt: `Delete lead ${persistCode}` });
  check("delete requires approval (sensitive mode)", delCmd.json.status === "awaiting_approval", JSON.stringify(delCmd.json));
  const stillThere = await api(`/api/leads/${created.json.data.id}`);
  check("record still exists before approval", stillThere.status === 200);
  const reject = await post(`/api/approvals/${delCmd.json.verification.approvalId}/decide`, { approve: false });
  check("approval rejected, nothing deleted", /Rejected/.test(reject.json.execution));

  const webLead = await post("/api/web-to-lead", { name: "Web Visitor", company: "Website Co", email: "web@website.example" });
  check("web-to-lead creates lead", webLead.status === 201 && webLead.json.verified === true);
  const webCase = await post("/api/web-to-case", { subject: "Website support request", email: "sarah@brightpathhealth.com", priority: "High" });
  check("web-to-case creates case", webCase.status === 201 && webCase.json.verified === true);

  const setup = await api("/api/setup");
  check("setup users/profiles/flows/integrations", setup.json.users.length === 5 && setup.json.profiles.length === 6 && setup.json.flows.length === 5 && setup.json.integrations.length === 9);
  const flowRun = await post(`/api/flows/${setup.json.flows[0].id}/run`, { recordName: "Test lead" });
  check("flow executes + records run", flowRun.json.data.status === "Completed" && flowRun.json.steps.length >= 3);

  console.log("== Timing (local, production build) ==");
  const timings = [];
  timings.push(await timeIt("GET / (page HTML)", 10, async () => {
    const t0 = performance.now(); await fetch(`${BASE}/`); return performance.now() - t0;
  }));
  timings.push(await timeIt("GET /api/leads (list)", 30, async () => (await api("/api/leads?limit=50")).ms));
  timings.push(await timeIt("GET /api/leads/:id (detail)", 30, async () => (await api(`/api/leads/${sarah.id}`)).ms));
  timings.push(await timeIt("GET /api/dashboard", 20, async () => (await api("/api/dashboard")).ms));
  timings.push(await timeIt("POST /api/leads (create)", 15, async (i) => (await post("/api/leads", { name: `Timing Lead ${i}`, company: "Timing Co", ownerName: "Usman Iqbal" })).ms));
  timings.push(await timeIt("PATCH /api/leads/:id (update)", 15, async () => (await api(`/api/leads/${sarah.id}`, { method: "PATCH", body: JSON.stringify({ score: 88 }) })).ms));

  console.log("== Restart persistence ==");
  await stop(app);
  await startApp();
  const afterAppRestart = await api(`/api/leads/${created.json.data.id}`);
  check("lead persists across app restart", afterAppRestart.json.data?.code === persistCode && afterAppRestart.json.data?.status === "Qualified");

  await stop(app);
  await stop(pg);
  await startPg();
  await startApp();
  const afterDbRestart = await api(`/api/leads/${created.json.data.id}`);
  check("lead persists across database restart", afterDbRestart.json.data?.code === persistCode);
  const health2 = await api("/api/health");
  check("counts survive restarts", health2.json.leads >= 27, JSON.stringify(health2.json));

  console.log("\n== Summary ==");
  console.log(JSON.stringify({ passed, failures, timings }, null, 2));
  if (failures.length) process.exitCode = 1;
  else console.log(`ALL ${passed} CHECKS PASSED`);
} finally {
  await stop(app);
  await stop(pg);
}
