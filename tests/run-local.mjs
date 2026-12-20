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
let cookie = "";
async function api(path, opts = {}) {
  const t0 = performance.now();
  const res = await fetch(`${BASE}${path}`, { ...opts, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...(opts.headers ?? {}) } });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie && opts.captureCookie) cookie = setCookie.split(";")[0];
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, ms: performance.now() - t0 };
}
async function waitRun(runId, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await api(`/api/agents/runs?runId=${runId}`);
    const run = r.json.data?.[0];
    if (run && ["completed", "failed", "awaiting_approval"].includes(run.status)) return run;
    await sleep(400);
  }
  throw new Error(`run ${runId} did not finish`);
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
  execSync("./node_modules/.bin/prisma migrate deploy", { env: { ...process.env, DATABASE_URL: DB_URL, DATABASE_URL_UNPOOLED: DB_URL, PRISMA_SCHEMA_ENGINE_BINARY: `${process.cwd()}/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x` }, stdio: "pipe" });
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

  console.log("== Auth + plans ==");
  const unauth = await api("/api/dashboard");
  check("unauthenticated API blocked 401", unauth.status === 401, String(unauth.status));
  const plans = await api("/api/plans");
  check("plans public Basic/Standard/Premium $25/$100/$195",
    plans.json.plans?.map((x) => x.price).join(",") === "25,100,195", JSON.stringify(plans.json).slice(0, 200));
  const wrong = await post("/api/auth/login", { email: "usmaniqbal580@gmail.com", password: "wrong-password-123" });
  check("wrong admin password rejected 401", wrong.status === 401);
  const reg = await api("/api/auth/register", { method: "POST", captureCookie: true,
    body: JSON.stringify({ name: "Test Admin", email: "test-admin@example.com", company: "Test Co", password: "test-pass-123", plan: "Premium" }) });
  check("register Premium + auto-login cookie", reg.status === 201 && reg.json.user.plan === "Premium" && cookie.includes("nuraxo_session"), JSON.stringify(reg.json).slice(0, 200));
  const me = await api("/api/auth/me");
  check("session me returns user + limits", me.json.user?.email === "test-admin@example.com" && me.json.limits?.maxAgents >= 100);
  const dup = await post("/api/auth/register", { name: "Dup", email: "test-admin@example.com", password: "test-pass-123", plan: "Basic" });
  check("duplicate email 409", dup.status === 409);
  const relogin = await api("/api/auth/login", { method: "POST", captureCookie: true,
    body: JSON.stringify({ email: "test-admin@example.com", password: "test-pass-123" }) });
  check("login with correct password", relogin.status === 200 && relogin.json.user.plan === "Premium");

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

  const qualifyStart = await post("/api/agents/run", { agent: "AG-2", task: "Qualify hot leads" });
  check("agent run queued 202", qualifyStart.status === 202 && !!qualifyStart.json.runId, JSON.stringify(qualifyStart.json).slice(0, 200));
  const qualify = await waitRun(qualifyStart.json.runId);
  check("agent run completes + verification + step log",
    qualify.status === "completed" && qualify.verification.hotLeads >= 4 && Array.isArray(qualify.steps) && qualify.steps.length >= 4,
    JSON.stringify(qualify.verification));

  const parallel = await post("/api/agents/run-parallel", {
    items: [
      { agent: "AG-1", task: "Forecast the pipeline" },
      { agent: "AG-3", task: "Triage urgent cases" },
      { agent: "AG-5", task: "Campaign performance report" },
    ],
  });
  check("3 agents queued in parallel", parallel.status === 202 && parallel.json.runIds?.length === 3, JSON.stringify(parallel.json).slice(0, 300));
  const parallelDone = await Promise.all(parallel.json.runIds.map((id) => waitRun(id)));
  check("3 parallel agents complete", parallelDone.every((r) => r.status === "completed"), parallelDone.map((r) => r.status).join(","));

  const selfTest = await post("/api/agents/self-test", {});
  check("agent self-test suite passes", selfTest.json.total >= 24 && selfTest.json.passed === selfTest.json.total,
    `${selfTest.json.passed}/${selfTest.json.total}`);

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
  check("setup has no passwordHash leak", !JSON.stringify(setup.json).includes("passwordHash") && !JSON.stringify(setup.json).includes("scrypt$"));
  check("setup users/profiles/flows/integrations", setup.json.users.length === 7 && setup.json.profiles.length === 6 && setup.json.flows.length === 5 && setup.json.integrations.length === 9);
  const flowRun = await post(`/api/flows/${setup.json.flows[0].id}/run`, { recordName: "Test lead" });
  check("flow executes + records run", flowRun.json.data.status === "Completed" && flowRun.json.steps.length >= 3);

  console.log("== Salesforce-style working features (button audit APIs) ==");
  const notif = await api("/api/notifications");
  check("notifications panel data", notif.status === 200 && Array.isArray(notif.json.data));
  const gsearch = await api("/api/global-search?q=Sarah");
  check("global search grouped results", gsearch.status === 200 && JSON.stringify(gsearch.json).includes("Sarah"));
  const chatter = await post("/api/chatter", { type: "leads", id: sarah.id, name: sarah.name, body: "Called Sarah, follow up Friday", kind: "chatter" });
  check("chatter post created", chatter.status === 201 && chatter.json.verified === true);
  const chatterList = await api(`/api/chatter?type=leads&id=${sarah.id}&name=${encodeURIComponent(sarah.name)}`);
  check("chatter timeline lists post", JSON.stringify(chatterList.json).includes("follow up Friday"));
  const bulkLead = await post("/api/leads", { name: "Bulk Test", company: "Bulk Co", ownerName: "Usman Iqbal" });
  const bulk = await post("/api/bulk", { resource: "leads", ids: [bulkLead.json.data.id], action: "update", fields: { status: "Working" } });
  check("bulk status update", bulk.status === 200 && JSON.stringify(bulk.json).includes("Working") || bulk.json.updated >= 1, JSON.stringify(bulk.json).slice(0, 200));
  const reports = await api("/api/reports?status=New");
  check("reports with filters", reports.status === 200 && reports.json.kpis?.pipeline > 0 && Array.isArray(reports.json.pipelineByStage));
  const campaigns = await api("/api/campaigns?limit=5");
  const member = await post("/api/campaign-members", { campaignId: campaigns.json.data[0].id, name: "Member Test", email: "member@test.example", status: "Member" });
  check("campaign member added", member.status === 201 && member.json.verified === true);
  const convLead = await post("/api/leads", { name: "Convert Test", company: "Convert Co", email: "convert@test.example", ownerName: "Usman Iqbal" });
  const converted = await post("/api/lead-convert", { id: convLead.json.data.id, createOpportunity: true });
  check("lead convert with opportunity", converted.status === 200 || converted.status === 201, JSON.stringify(converted.json).slice(0, 200));
  const planReq = await post("/api/plan-request", { plan: "Standard" });
  check("plan change request to approvals (no payment)", planReq.status === 201 && /No payment/.test(planReq.json.note ?? ""));
  const intTest = await post("/api/integration-test", { channel: "Email", message: "Test" });
  check("integration test labelled simulated", JSON.stringify(intTest.json).toLowerCase().includes("simulated"));
  const profile = await api("/api/auth/profile");
  check("my profile loads", profile.status === 200 && profile.json.user?.email === "test-admin@example.com");
  const badPwChange = await post("/api/auth/change-password", { currentPassword: "not-the-password", newPassword: "new-pass-456" });
  check("change password rejects wrong current", badPwChange.status === 400 || badPwChange.status === 401, String(badPwChange.status));
  const adminUser = await post("/api/admin-users", { name: "Managed User", email: "managed@test.example", password: "managed-pass-1", title: "Sales Rep" });
  check("admin creates user", adminUser.status === 201 && !JSON.stringify(adminUser.json).includes("passwordHash"));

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
