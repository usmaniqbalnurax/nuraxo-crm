// Agent-focused end-to-end tests: real PostgreSQL (PGlite) + Prisma
// migrations + seed + Next.js server (dev mode by default so API routes
// compile on demand; set AGENT_TEST_PROD=1 to use a production build).
// Exercises every agent path: async queue, parallel + same-agent ordering,
// delegation (incl. cycle), create/train agent, approvals approve/reject,
// command-center intents, clarification, plan limits, suggest autonomy,
// invalid-Gemini-key fallback, stranded-run recovery, and the self-test.
// Usage: node tests/agent-tests.mjs
import { spawn, execSync } from "node:child_process";
import { rmSync } from "node:fs";

const PG_PORT = 55433;
const APP_PORT = 3101;
// pgbouncer=true disables prepared statements: PGlite multiplexes one
// backend, so named statements would collide between clients.
const DB_URL = `postgresql://postgres:postgres@127.0.0.1:${PG_PORT}/postgres?connection_limit=1&pgbouncer=true`;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const TAG = `AgentTest${Date.now().toString(36)}`;
let passed = 0;
const failures = [];

function check(name, cond, extra = "") {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name} ${String(extra).slice(0, 300)}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startProc(cmd, args, env = {}) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  p.stdout.on("data", () => {});
  p.stderr.on("data", (d) => process.stderr.write(`[proc] ${d}`));
  return p;
}
async function waitFor(url, label, timeoutMs = 180000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return; } catch {}
    await sleep(400);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
async function stop(proc) {
  if (!proc) return;
  try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch {} }
  await sleep(1200);
  try { process.kill(-proc.pid, "SIGKILL"); } catch {}
  await sleep(400);
}

let cookie = "";
async function api(path, opts = {}) {
  const { timeoutMs = 60000, useCookie = true, ...rest } = opts;
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...rest,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "Content-Type": "application/json",
        ...(useCookie && cookie ? { Cookie: cookie } : {}),
        ...(rest.headers ?? {}),
      },
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie && opts.captureCookie) cookie = setCookie.split(";")[0];
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } catch (e) {
    return { status: 0, json: { error: String(e?.message ?? e) } };
  }
}
const post = (path, body, opts = {}) => api(path, { method: "POST", body: JSON.stringify(body), ...opts });
const cmd = (prompt, opts = {}) => post("/api/command", { prompt }, opts);
async function waitRun(runId, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await api(`/api/agents/runs?runId=${runId}`);
    const run = r.json.data?.[0];
    if (run && ["completed", "failed", "awaiting_approval"].includes(run.status)) return run;
    await sleep(350);
  }
  return null;
}
const listQ = async (resource, q) => (await api(`/api/${resource}?q=${encodeURIComponent(q)}&limit=50`)).json.data ?? [];

let pg, app;
try {
  console.log("== Fresh PostgreSQL (PGlite) + migrations + seed ==");
  rmSync(".agent-test-pgdata", { recursive: true, force: true });
  pg = startProc("node", ["scripts/pglite-server.mjs", ".agent-test-pgdata", String(PG_PORT)]);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("PGlite did not become ready")), 60000);
    pg.stdout.on("data", (d) => { if (String(d).includes("PGLITE_READY")) { clearTimeout(t); resolve(); } });
  });
  execSync("./node_modules/.bin/prisma migrate deploy", {
    env: {
      ...process.env, DATABASE_URL: DB_URL, DATABASE_URL_UNPOOLED: DB_URL,
      // Local sandbox: use the bundled schema engine, no checkpoint calls.
      CHECKPOINT_DISABLE: "1",
      PRISMA_SCHEMA_ENGINE_BINARY: `${process.cwd()}/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x`,
    },
    stdio: "pipe",
  });
  execSync("./node_modules/.bin/tsx prisma/seed.ts", {
    env: { ...process.env, DATABASE_URL: DB_URL, DATABASE_URL_UNPOOLED: DB_URL }, stdio: "pipe",
  });
  console.log("  ✓ migrated + seeded");

  const prod = process.env.AGENT_TEST_PROD === "1";
  app = startProc("./node_modules/.bin/next", [prod ? "start" : "dev", "-p", String(APP_PORT)], {
    DATABASE_URL: DB_URL, DATABASE_URL_UNPOOLED: DB_URL,
  });
  await waitFor(`${BASE}/api/health`, "next server");
  console.log(`  ✓ server ready (${prod ? "production" : "dev"})`);

  const reg = await api("/api/auth/register", {
    method: "POST", captureCookie: true, useCookie: false,
    body: JSON.stringify({ name: "Agent Tester", email: `agent-tester-${TAG}@example.com`, company: "Test Co", password: "test-pass-123", plan: "Premium" }),
  });
  check("register Premium tester", reg.status === 201 && !!cookie, JSON.stringify(reg.json).slice(0, 200));
  const testerId = reg.json.user?.id;

  console.log("== Command intents: create/update/search/forecast/move/convert ==");
  const leadCmd = await cmd(`create lead ${TAG} Alice at ${TAG} Acme, hot, email alice-${TAG}@example.com`);
  const leadCode = leadCmd.json.verification?.code;
  const leadRows = await listQ("leads", TAG);
  const lead = leadRows.find((l) => l.code === leadCode);
  check("create lead (hot, clean company)", leadCmd.json.status === "completed" && lead?.rating === "Hot" && lead?.company === `${TAG} Acme`,
    JSON.stringify({ r: leadCmd.json.result, company: lead?.company, rating: lead?.rating }));

  const upd = await cmd(`update lead ${leadCode} status to Working`);
  check("update lead status", upd.json.status === "completed" && (await listQ("leads", TAG)).find((l) => l.code === leadCode)?.status === "Working", upd.json.result);
  const badUpd = await cmd(`update lead ${leadCode} status to Banana`);
  check("invalid enum value -> clarification, unchanged",
    badUpd.json.status === "needs_clarification" && (await listQ("leads", TAG)).find((l) => l.code === leadCode)?.status === "Working",
    JSON.stringify(badUpd.json).slice(0, 200));

  const search = await cmd(`search leads ${TAG}`);
  check("search leads by text", search.json.verification?.count >= 1, search.json.result);
  const searchStatus = await cmd("search leads status Working");
  check("search leads by status filter", searchStatus.json.verification?.count >= 1, searchStatus.json.result);

  const oppCmd = await cmd(`create opportunity ${TAG} Rollout amount 41000`);
  const oppCode = oppCmd.json.verification?.code;
  const forecast = await cmd("forecast the pipeline");
  check("forecast includes new opportunity", Number(forecast.json.verification?.pipeline) >= 41000, forecast.json.result);
  const move = await cmd(`move ${oppCode} to Negotiation`);
  check("move opportunity stage", move.json.status === "completed" &&
    (await listQ("opportunities", TAG)).find((o) => o.code === oppCode)?.stage === "Negotiation", move.json.result);
  const moveStageWord = await cmd(`move opportunity ${oppCode} stage to Proposal`);
  check("move with 'stage' word", moveStageWord.json.status === "completed" &&
    (await listQ("opportunities", TAG)).find((o) => o.code === oppCode)?.stage === "Proposal", moveStageWord.json.result);
  const closeWon = await cmd(`move ${oppCode} to Closed Won`);
  const oppRow = (await listQ("opportunities", TAG)).find((o) => o.code === oppCode);
  check("close won sets probability 100", closeWon.json.status === "completed" && oppRow?.probability === 100, JSON.stringify(oppRow));

  const conv = await cmd(`convert lead ${leadCode}`);
  const convLead = (await listQ("leads", TAG)).find((l) => l.code === leadCode);
  check("convert lead -> account+contact", conv.json.status === "completed" && convLead?.status === "Converted" && !!convLead?.convertedAccountId && !!convLead?.convertedContactId, conv.json.result);
  const conv2 = await cmd(`convert lead ${leadCode}`);
  check("convert again is idempotent", conv2.json.verification?.alreadyConverted === true, conv2.json.result);

  console.log("== Assign task / lead ==");
  const taskCmd = await cmd(`create task to ${TAG} follow up`);
  const taskCode = taskCmd.json.verification?.code;
  const assign = await cmd(`assign task ${taskCode} to Agent Tester`);
  const taskRow = (await listQ("tasks", TAG)).find((t) => t.code === taskCode);
  check("assign task to user", assign.json.status === "completed" && taskRow?.ownerId === testerId,
    JSON.stringify({ r: assign.json.result, ownerId: taskRow?.ownerId, testerId }));
  const lead2 = await cmd(`create lead ${TAG} Bea at ${TAG} Beta`);
  const assignLead = await cmd(`assign lead ${lead2.json.verification?.code} to Agent Tester`);
  const lead2Row = (await listQ("leads", TAG)).find((l) => l.code === lead2.json.verification?.code);
  check("assign lead to user", assignLead.json.status === "completed" && lead2Row?.ownerName === "Agent Tester" && lead2Row?.ownerId === testerId,
    JSON.stringify({ r: assignLead.json.result, ownerName: lead2Row?.ownerName }));

  console.log("== Train / recall / rules applied ==");
  const train = await cmd(`train AG-1: ${TAG} always verify before reporting`);
  check("train agent by code", train.json.status === "completed" && train.json.verification?.verified === true, train.json.result);
  const recall = await post("/api/agents/run", { agent: "AG-1", task: "what rules do you remember?", wait: true });
  check("recall rules + rulesApplied in verification",
    String(recall.json.data?.output ?? "").includes(TAG) && Number(recall.json.data?.verification?.rulesApplied) >= 1,
    JSON.stringify(recall.json.data?.verification));

  console.log("== Delegate (both phrasings) ==");
  const del1 = await cmd("delegate service report to AG-3");
  check("delegate X to agent", del1.json.verification?.childStatus === "completed", del1.json.result);
  const del2 = await cmd("delegate to AG-3: service report");
  check("delegate to agent: X", del2.json.verification?.childStatus === "completed", del2.json.result);

  console.log("== Create agent / duplicate / build flow ==");
  const agentsBefore = (await api("/api/agents?limit=100")).json.total;
  const mkAgent = await cmd(`create agent ${TAG} Renewals Agent for Sales Cloud`);
  const agentsAfter = await listQ("agents", TAG);
  check("create agent via command", mkAgent.json.status === "completed" && agentsAfter.length === 1, mkAgent.json.result);
  const mkDup = await cmd(`create agent ${TAG} Renewals Agent for Sales Cloud`);
  check("duplicate agent name refused, no second agent",
    (await listQ("agents", TAG)).length === 1 && /already exists/i.test(mkDup.json.result ?? ""), mkDup.json.result);
  const flow = await cmd(`create automation to escalate critical cases ${TAG}`);
  const flowRow = (await listQ("flows", TAG))[0];
  check("build automation (case object detected)", flow.json.status === "completed" && flowRow?.objectName === "Case" && flowRow?.status === "Draft",
    JSON.stringify({ r: flow.json.result, objectName: flowRow?.objectName }));
  check("agent count grew by exactly one", (await api("/api/agents?limit=100")).json.total === agentsBefore + 1);

  console.log("== Approvals: reject keeps, approve executes, decide guards ==");
  const seg = await cmd(`create segment ${TAG} Seg: rating Hot`);
  const segCode = seg.json.verification?.code;
  const delReq = await cmd(`delete segment ${segCode}`);
  const approvalId = delReq.json.verification?.approvalId;
  check("delete requires approval, record exists",
    delReq.json.status === "awaiting_approval" && !!approvalId && (await listQ("segments", TAG)).length === 1, delReq.json.result);
  const noApproveField = await post(`/api/approvals/${approvalId}/decide`, {});
  check("decide without approve boolean -> 400, still pending", noApproveField.status === 400, JSON.stringify(noApproveField.json));
  const reject = await post(`/api/approvals/${approvalId}/decide`, { approve: false });
  check("reject keeps record", /Rejected/.test(reject.json.execution ?? "") && (await listQ("segments", TAG)).length === 1, reject.json.execution);
  const delReq2 = await cmd(`delete segment ${segCode}`);
  const approve = await post(`/api/approvals/${delReq2.json.verification?.approvalId}/decide`, { approve: true });
  check("approve executes delete, verified gone",
    approve.json.verification?.verified === true && (await listQ("segments", TAG)).length === 0, approve.json.execution);
  const doubleDecide = await post(`/api/approvals/${delReq2.json.verification?.approvalId}/decide`, { approve: true });
  check("double decide rejected", doubleDecide.status === 400, JSON.stringify(doubleDecide.json));

  const sendReq = await cmd(`send email to someone-${TAG}@example.com: hello ${TAG}`);
  const sendApprove = await post(`/api/approvals/${sendReq.json.verification?.approvalId}/decide`, { approve: true });
  check("send approval -> simulated, not delivered",
    sendReq.json.status === "awaiting_approval" && sendApprove.json.verification?.simulated === true && sendApprove.json.verification?.sent === false,
    sendApprove.json.execution);

  console.log("== Clarification: unknown / ambiguous / missing detail ==");
  const unknown = await cmd("flibberty gibbet the widget please");
  check("unknown prompt -> clarification", unknown.json.status === "needs_clarification", JSON.stringify(unknown.json).slice(0, 200));
  const noCompany = await cmd(`create lead ${TAG} NoCompany`);
  check("lead without company -> clarification, nothing created",
    noCompany.json.status === "needs_clarification" && !(await listQ("leads", "NoCompany")).length, noCompany.json.result);
  await cmd(`create lead ${TAG} Twin at ${TAG} One`);
  await cmd(`create lead ${TAG} Twin at ${TAG} Two`);
  const ambDelete = await cmd(`delete lead ${TAG} Twin`);
  check("ambiguous delete by name -> clarification, both kept",
    ambDelete.json.status === "needs_clarification" && (await listQ("leads", "Twin")).length === 2, ambDelete.json.result);

  console.log("== Async queue: lifecycle, steps, parallel, same-agent order ==");
  const queued = await post("/api/agents/run", { agent: "AG-2", task: "Qualify hot leads" });
  check("run queued 202", queued.status === 202 && !!queued.json.runId, JSON.stringify(queued.json).slice(0, 200));
  const done = await waitRun(queued.json.runId);
  const labels = (done?.steps ?? []).map((s) => s.label);
  check("run completes with full step log + brain label",
    done?.status === "completed" && ["Queued", "Understand task", "Plan", "Execute on database", "Verify read-back", "Report"].every((l) => labels.includes(l)) &&
    done?.verification?.brain === "deterministic",
    JSON.stringify({ status: done?.status, labels, brain: done?.verification?.brain }));

  const parallel = await post("/api/agents/run-parallel", {
    items: [
      { agent: "AG-1", task: "Forecast the pipeline" },
      { agent: "AG-3", task: "Triage urgent cases" },
      { agent: "AG-5", task: "Campaign performance report" },
    ],
  });
  const parallelDone = await Promise.all((parallel.json.runIds ?? []).map((id) => waitRun(id)));
  check("3 agents in parallel complete", parallel.status === 202 && parallelDone.length === 3 && parallelDone.every((r) => r?.status === "completed"),
    parallelDone.map((r) => r?.status).join(","));

  const ordered = await post("/api/agents/run-parallel", {
    items: ["A", "B", "C"].map((x) => ({ agent: "AG-4", task: `create task to ${TAG} order ${x}` })),
  });
  const orderedDone = await Promise.all((ordered.json.runIds ?? []).map((id) => waitRun(id)));
  const orderedCodes = orderedDone.map((r) => r?.verification?.code);
  check("same-agent queue preserves submission order",
    orderedCodes.length === 3 && orderedCodes.every(Boolean) &&
    orderedCodes[0] < orderedCodes[1] && orderedCodes[1] < orderedCodes[2],
    orderedCodes.join(","));

  const badAgent = await post("/api/agents/run", { agent: "AG-999", task: "forecast" });
  check("unknown agent -> 400", badAgent.status === 400, JSON.stringify(badAgent.json));

  console.log("== Invalid Gemini key -> labelled deterministic fallback ==");
  const badKey = await cmd("forecast the pipeline", { headers: { "x-gemini-key": "invalid-test-key-not-real" }, timeoutMs: 45000 });
  check("invalid key still completes, brain=deterministic, fallback noted",
    badKey.json.status === "completed" && badKey.json.brain === "deterministic" &&
    /fallback|unavailable/i.test(JSON.stringify(badKey.json.verification ?? {})),
    JSON.stringify({ brain: badKey.json.brain, v: badKey.json.verification }).slice(0, 300));

  console.log("== Plan agent limit (Basic user) ==");
  const basicCookieSaved = cookie;
  const basic = await api("/api/auth/register", {
    method: "POST", captureCookie: true, useCookie: false,
    body: JSON.stringify({ name: "Basic Tester", email: `basic-${TAG}@example.com`, password: "test-pass-123", plan: "Basic" }),
  });
  check("register Basic tester", basic.status === 201, JSON.stringify(basic.json).slice(0, 150));
  const basicMk = await cmd(`create agent ${TAG} Basic Agent for Sales Cloud`);
  check("Basic plan agent limit enforced in command path",
    basicMk.json.status !== "completed" && /plan|limit|upgrade/i.test(basicMk.json.result ?? "") &&
    !(await listQ("agents", "Basic Agent")).length,
    JSON.stringify(basicMk.json).slice(0, 250));
  cookie = basicCookieSaved;

  console.log("== Suggest autonomy proposes only ==");
  await cmd("set autonomy to suggest");
  const suggested = await cmd(`create lead ${TAG} Suggested at ${TAG} Co`);
  const suggestedRows = await listQ("leads", "Suggested");
  check("suggest mode does not write", suggestedRows.length === 0 && /suggest/i.test(suggested.json.result ?? ""),
    JSON.stringify(suggested.json).slice(0, 250));
  await cmd("set autonomy to sensitive");
  const afterSuggest = await cmd(`create lead ${TAG} Suggested at ${TAG} Co`);
  check("sensitive mode writes again", afterSuggest.json.status === "completed" && (await listQ("leads", "Suggested")).length === 1, afterSuggest.json.result);

  console.log("== Self-test suite ==");
  const selfTest = await post("/api/agents/self-test", {}, { timeoutMs: 180000 });
  check(`self-test passes (${selfTest.json.passed}/${selfTest.json.total})`,
    selfTest.json.total >= 40 && selfTest.json.passed === selfTest.json.total,
    (selfTest.json.results ?? []).filter((r) => !r.pass).map((r) => `${r.task}: ${r.detail}`).join(" | ").slice(0, 400));
  check("self-test cleaned up", selfTest.json.cleanedUp === true &&
    !(await listQ("leads", "SelfTest")).length && !(await listQ("agents", "SelfTest")).length);

  console.log("== Delegation cycle does not deadlock ==");
  const cycle = await cmd("delegate delegate forecast the pipeline to AG-1 to AG-3", { timeoutMs: 30000 });
  check("delegation cycle refused, completes",
    cycle.status === 200 && /cycle|already|itself|chain/i.test(cycle.json.result ?? ""),
    JSON.stringify(cycle.json).slice(0, 300));

  console.log("== Stranded run recovery ==");
  process.env.DATABASE_URL = DB_URL;
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  const ag2 = await prisma.agent.findUnique({ where: { code: "AG-2" } });
  const stranded = await prisma.agentRun.create({
    data: {
      agentId: ag2.id, task: `forecast the pipeline ${TAG}`, status: "queued",
      startedAt: new Date(Date.now() - 10 * 60 * 1000),
      steps: [{ at: new Date().toISOString(), label: "Queued", detail: "stranded", state: "running" }],
    },
  });
  const stuckRunning = await prisma.agentRun.create({
    data: {
      agentId: ag2.id, task: `forecast the pipeline ${TAG} stuck`, status: "running",
      startedAt: new Date(Date.now() - 30 * 60 * 1000),
      steps: [{ at: new Date().toISOString(), label: "Queued", detail: "stuck", state: "done" }],
    },
  });
  await prisma.$disconnect();
  await api("/api/agents/runs?limit=5"); // polling triggers the recovery sweep
  const recovered = await waitRun(stranded.id, 30000);
  check("stranded queued run resumes and completes", recovered?.status === "completed", recovered?.status);
  const stuck = await waitRun(stuckRunning.id, 30000);
  check("stale running run marked failed (interrupted), not stranded",
    stuck?.status === "failed" && /interrupt|restart|stale/i.test(stuck?.output ?? ""), JSON.stringify(stuck?.output));

  console.log(`\n== Summary: ${passed} passed, ${failures.length} failed ==`);
  if (failures.length) { console.log("Failures:", failures.join("; ")); process.exitCode = 1; }
  else console.log(`ALL ${passed} AGENT CHECKS PASSED`);
} finally {
  await stop(app);
  await stop(pg);
  rmSync(".agent-test-pgdata", { recursive: true, force: true });
}
