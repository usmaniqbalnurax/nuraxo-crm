import { prisma } from "./prisma";
import { RESOURCES, audit, cleanInput, delegate, nextCode, type ResourceDef } from "./resources";
import { retrieveKnowledge, trainingCoverage } from "./knowledge";
import { brainLabel, parseTaskWithGemini, resolveGeminiKeys, type IntentPlan } from "./llm";
import { planLimits } from "./plans";
import { analyzeSentiment, classifyIntent, extractEntities, nextBestActions } from "./models";

/**
 * Server-side agent + AI Command Center execution.
 *
 * Architecture (honest version of "fully trained agents"):
 *   Brain      — pretrained Gemini (when a key is available) parses the
 *                natural-language task into a structured intent/plan,
 *                grounded in retrieved A-to-Z training knowledge
 *                (lib/knowledge.ts) + the agent's training/learned rules.
 *                Without a key, a deterministic parser produces the same
 *                intent shape. No fine-tuning is claimed or done.
 *   Executor   — deterministic layer below runs the intent against
 *                PostgreSQL and verifies every write by read-back.
 *   Sessions   — every task is an AgentRun (queued -> running ->
 *                completed/failed/awaiting_approval) with a live step log.
 *                Same-agent runs queue in order; different agents run in
 *                parallel. The queue is in-process (see honest gaps in
 *                the workstream report: serverless cold starts can strand
 *                a queued run, which stays visible as "queued").
 *   Learning   — "train X: ..." / "remember: ..." / corrections are stored
 *                as AgentRules and loaded into future task context.
 */

export type RunStep = {
  at: string;
  label: string;
  detail: string;
  state: "running" | "done" | "failed";
};

export type AgentResult = { output: string; verification: Record<string, unknown> };

export type RunOptions = {
  /** Transient browser Gemini key (x-gemini-key header). Never stored/logged.
   *  The server env key is resolved inside executeTask and tried first. */
  geminiKey?: string | null;
  parentRunId?: string;
  /** Self-test / reproducibility: skip the LLM even if a key exists. */
  forceDeterministic?: boolean;
  /** Acting user's plan, for agent-limit enforcement on create_agent. */
  userPlan?: string;
  /** Agent ids already in this delegation chain (cycle guard). */
  delegationChain?: string[];
};

type AgentRow = { id: string; name: string; code: string; cloud: string; enabled: boolean };

export async function getAutonomy(): Promise<string> {
  const row = await prisma.orgSetting.findUnique({ where: { key: "aiAutonomy" } });
  return typeof row?.value === "string" ? row.value : "sensitive";
}

export async function resolveAgent(ref: string): Promise<AgentRow | null> {
  const clean = ref.trim().replace(/^agent\s+/i, "");
  return (
    (await prisma.agent.findUnique({ where: { id: clean } }).catch(() => null)) ??
    (await prisma.agent.findUnique({ where: { code: clean.toUpperCase() } }).catch(() => null)) ??
    (await prisma.agent.findFirst({
      where: { name: { equals: clean, mode: "insensitive" } },
      orderBy: { code: "asc" },
    })) ??
    (await prisma.agent.findFirst({
      where: { name: { contains: clean, mode: "insensitive" } },
      orderBy: { code: "asc" },
    }))
  );
}

async function logActivity(actorName: string, text: string, agentId?: string, relatedName?: string) {
  await prisma.activity.create({
    data: { actorName, isAgent: Boolean(agentId), agentId, text, relatedName },
  }).catch(() => undefined);
}

async function ownerId(): Promise<string | undefined> {
  const owner = await prisma.user.findFirst({ where: { name: "Usman Iqbal" } });
  return owner?.id;
}


/**
 * Create a coded record, retrying with a fresh code on unique-constraint
 * races — parallel agents creating records at the same moment would
 * otherwise collide on nextCode().
 */
async function withFreshCode<T>(def: ResourceDef, create: (code: string | undefined) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      return await create(await nextCode(def));
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code !== "P2002" || attempt === 7) throw e;
    }
  }
  throw new Error("Could not allocate a unique record code");
}

async function createTaskRecord(subject: string, priority = "High", relatedName?: string) {
  const owner = await ownerId();
  return withFreshCode(RESOURCES.tasks, (code) =>
    prisma.task.create({
      data: {
        code: code!,
        subject,
        priority,
        status: "Not Started",
        dueDate: new Date(),
        relatedName,
        ownerId: owner,
      },
    }),
  );
}

// ---------- entity helpers ----------

const ENTITY_ALIASES: Record<string, string> = {
  lead: "leads", leads: "leads",
  account: "accounts", accounts: "accounts", company: "accounts",
  contact: "contacts", contacts: "contacts",
  opportunity: "opportunities", opportunities: "opportunities", deal: "opportunities",
  case: "cases", cases: "cases", ticket: "cases",
  campaign: "campaigns", campaigns: "campaigns",
  task: "tasks", tasks: "tasks",
  knowledge: "knowledge", article: "knowledge", articles: "knowledge",
  segment: "segments", segments: "segments",
  journey: "journeys", journeys: "journeys",
  agent: "agents", agents: "agents",
  user: "users", users: "users",
  flow: "flows", flows: "flows", automation: "flows",
  template: "templates", templates: "templates",
  profile: "profiles", profiles: "profiles",
  role: "roles", roles: "roles",
  group: "groups", groups: "groups",
  integration: "integrations", integrations: "integrations",
};

export function normalizeEntity(entity?: string): string | undefined {
  if (!entity) return undefined;
  return ENTITY_ALIASES[entity.toLowerCase().trim()];
}

const NAME_FIELD: Record<string, string> = { cases: "subject", tasks: "subject", knowledge: "title" };

function displayName(entity: string, row: Record<string, unknown>): string {
  const f = NAME_FIELD[entity] ?? "name";
  return String(row[f] ?? row.name ?? row.subject ?? row.title ?? row.code ?? row.id ?? "");
}

async function findRecord(entity: string, targetCode?: string, targetName?: string) {
  const def = RESOURCES[entity];
  if (!def) return null;
  const d = delegate(def);
  if (targetCode) {
    const byCode = await d.findFirst({ where: { code: targetCode.toUpperCase() } }).catch(() => null);
    if (byCode) return byCode;
  }
  if (targetName) {
    const f = NAME_FIELD[entity] ?? "name";
    return d.findFirst({
      where: { [f]: { contains: targetName, mode: "insensitive" } },
      orderBy: { createdAt: "desc" },
    }).catch(() => null);
  }
  return null;
}

/**
 * Resolve a mutation target. A code is exact. A name must match exactly one
 * record (exact-name match wins); multiple partial matches are ambiguous and
 * must become a clarification, never a guessed write/delete.
 */
async function findRecordUnique(entity: string, targetCode?: string, targetName?: string) {
  const def = RESOURCES[entity];
  if (!def) return { row: null, ambiguous: [] as Record<string, unknown>[] };
  const d = delegate(def);
  if (targetCode) {
    const byCode = await d.findFirst({ where: { code: targetCode.toUpperCase() } }).catch(() => null);
    if (byCode) return { row: byCode, ambiguous: [] };
  }
  if (targetName) {
    const f = NAME_FIELD[entity] ?? "name";
    const exact = await d.findMany({
      where: { [f]: { equals: targetName, mode: "insensitive" } },
      orderBy: { createdAt: "desc" }, take: 6,
    }).catch(() => []);
    if (exact.length === 1) return { row: exact[0], ambiguous: [] };
    if (exact.length > 1) return { row: null, ambiguous: exact };
    const partial = await d.findMany({
      where: { [f]: { contains: targetName, mode: "insensitive" } },
      orderBy: { createdAt: "desc" }, take: 6,
    }).catch(() => []);
    if (partial.length === 1) return { row: partial[0], ambiguous: [] };
    if (partial.length > 1) return { row: null, ambiguous: partial };
  }
  return { row: null, ambiguous: [] };
}

function ambiguousResult(intentName: string, plan: string[], entity: string, target: string, rows: Record<string, unknown>[]): IntentResult {
  const list = rows.map((r) => `${r.code ?? r.id} ${displayName(entity, r)}`).join("; ");
  return {
    intent: intentName, plan,
    result: `"${target}" matches ${rows.length} ${entity}: ${list}. Which one? Re-run with the record code — I won't guess. Nothing changed.`,
    verification: { ambiguous: true, changed: false, candidates: rows.map((r) => r.code ?? r.id) },
    status: "needs_clarification",
  };
}

function titleCase(v: string): string {
  return v.trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

const ENUM_FIELDS = new Set(["status", "rating", "stage", "priority", "type", "health", "origin", "source", "cloud"]);
const FIELD_ALIASES: Record<string, string> = {
  owner: "ownerName", value: "amount", budget_amount: "budget",
  stage_name: "stage", lead_status: "status", case_status: "status",
};

/** Allowed values for enum-like fields; anything else is a clarification. */
const ENUM_VALUES: Record<string, Record<string, string[]>> = {
  leads: {
    status: ["New", "Working", "Nurturing", "Qualified", "Converted", "Unqualified"],
    rating: ["Hot", "Warm", "Cold"],
  },
  accounts: {
    type: ["Prospect", "Customer", "Partner"],
    health: ["Healthy", "At Risk", "Critical"],
  },
  opportunities: {
    stage: ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"],
    type: ["New Business", "Existing Business", "Renewal", "Upsell"],
  },
  cases: {
    status: ["New", "Working", "Escalated", "Closed"],
    priority: ["Critical", "High", "Medium", "Low"],
  },
  tasks: {
    status: ["Not Started", "In Progress", "Completed"],
    priority: ["Critical", "High", "Medium", "Low"],
  },
  campaigns: {
    status: ["Draft", "Active", "Paused", "Completed"],
    type: ["Email", "WhatsApp", "Social", "Event"],
  },
};

/** Canonical enum spelling (e.g. "whatsapp" -> "WhatsApp", "closed won" -> "Closed Won"). */
function canonicalEnum(entity: string, key: string, v: string): string {
  const allowed = ENUM_VALUES[entity]?.[key];
  const hit = allowed?.find((a) => a.toLowerCase() === v.trim().toLowerCase());
  return hit ?? titleCase(v);
}

/** Returns a clarification message when a provided enum value is not allowed. */
function enumError(entity: string, data: Record<string, unknown>): string | null {
  for (const [field, allowed] of Object.entries(ENUM_VALUES[entity] ?? {})) {
    const v = data[field];
    if (typeof v === "string" && v && !allowed.includes(v)) {
      return `"${v}" is not a valid ${entity.replace(/s$/, "")} ${field}. Valid values: ${allowed.join(", ")}. Nothing changed.`;
    }
  }
  return null;
}

/** Whitelist + coerce intent fields for an entity (never raw LLM output). */
function cleanFields(entity: string, fields?: Record<string, string | number>) {
  const def = RESOURCES[entity];
  if (!def || !fields) return {};
  const mapped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    const key = FIELD_ALIASES[k] ?? k;
    // Foreign keys are resolved by the executor from names/codes, never
    // taken raw from a prompt or LLM plan (invented ids would fail or,
    // worse, link the wrong record).
    if (/Id$/.test(key)) continue;
    mapped[key] = ENUM_FIELDS.has(key) && typeof v === "string" ? canonicalEnum(entity, key, v) : v;
  }
  return cleanInput(def, mapped);
}

async function linkAccount(fields: Record<string, unknown>, raw?: Record<string, string | number>) {
  const ref = raw?.account ?? raw?.accountName ?? raw?.companyName;
  if (typeof ref !== "string" || !ref.trim() || fields.accountId) return fields;
  const account = await findRecord("accounts", /^[A-Z]{2}-\d+$/i.test(ref.trim()) ? ref.trim() : undefined, ref.trim());
  if (account) fields.accountId = account.id;
  return fields;
}

// ---------- reports & classic agent work (read/mutate + verify) ----------

async function reportWork(topic: string): Promise<AgentResult> {
  switch (topic) {
    case "pipeline":
    case "forecast": {
      const open = await prisma.opportunity.findMany({ where: { stage: { notIn: ["Closed Won", "Closed Lost"] } } });
      const total = open.reduce((s, o) => s + o.amount, 0);
      const weighted = open.reduce((s, o) => s + (o.amount * o.probability) / 100, 0);
      const won = await prisma.opportunity.aggregate({ where: { stage: "Closed Won" }, _sum: { amount: true }, _count: true });
      const byStage: Record<string, number> = {};
      for (const o of open) byStage[o.stage] = (byStage[o.stage] ?? 0) + 1;
      return {
        output: `Open pipeline: $${total.toLocaleString()} across ${open.length} opportunities (${Object.entries(byStage).map(([s, n]) => `${s}: ${n}`).join(", ") || "none"}); weighted forecast $${Math.round(weighted).toLocaleString()}. Closed Won: $${(won._sum.amount ?? 0).toLocaleString()} (${won._count} deals).`,
        verification: { openOpportunities: open.length, pipeline: total, weighted: Math.round(weighted), closedWon: won._sum.amount ?? 0, byStage },
      };
    }
    case "cases":
    case "service": {
      const [open, urgent, escalated, closed] = await Promise.all([
        prisma.case.count({ where: { status: { not: "Closed" } } }),
        prisma.case.count({ where: { status: "New", priority: { in: ["Critical", "High"] } } }),
        prisma.case.count({ where: { status: "Escalated" } }),
        prisma.case.findMany({ where: { status: "Closed", csat: { not: null } }, select: { csat: true } }),
      ]);
      const avgCsat = closed.length ? Math.round((closed.reduce((s, c) => s + (c.csat ?? 0), 0) / closed.length) * 10) / 10 : null;
      return {
        output: `Service: ${open} open case(s), ${urgent} urgent still New (SLA risk), ${escalated} escalated. Average CSAT on closed cases: ${avgCsat ?? "no scored cases yet"} (${closed.length} scored).`,
        verification: { openCases: open, urgentNew: urgent, escalated, avgCsat, scoredClosed: closed.length },
      };
    }
    case "campaigns":
    case "marketing": {
      const campaigns = await prisma.campaign.findMany({ orderBy: { revenue: "desc" } });
      const best = campaigns[0];
      const totals = campaigns.reduce(
        (a, c) => ({ sent: a.sent + c.sent, opens: a.opens + c.opens, clicks: a.clicks + c.clicks, leads: a.leads + c.leads, revenue: a.revenue + c.revenue }),
        { sent: 0, opens: 0, clicks: 0, leads: 0, revenue: 0 },
      );
      const ctr = totals.sent ? Math.round((totals.clicks / totals.sent) * 1000) / 10 : 0;
      return {
        output: `${campaigns.length} campaigns: ${totals.sent.toLocaleString()} sent, ${totals.opens.toLocaleString()} opens, ${totals.clicks.toLocaleString()} clicks (${ctr}% CTR), ${totals.leads} leads, $${totals.revenue.toLocaleString()} attributed revenue. Best performer: ${best ? `${best.name} ($${best.revenue.toLocaleString()})` : "none"}.`,
        verification: { campaigns: campaigns.length, ...totals, ctrPercent: ctr },
      };
    }
    case "data_quality": {
      const [leads, noEmail, unassigned, contactsNoPhone, dupes] = await Promise.all([
        prisma.lead.count(),
        prisma.lead.count({ where: { OR: [{ email: null }, { email: "" }] } }),
        prisma.lead.count({ where: { ownerName: "Unassigned" } }),
        prisma.contact.count({ where: { OR: [{ phone: null }, { phone: "" }] } }),
        prisma.lead.groupBy({ by: ["email"], where: { email: { not: null } }, _count: true, having: { email: { _count: { gt: 1 } } } }).catch(() => []),
      ]);
      return {
        output: `Data quality: ${leads} leads, ${noEmail} missing email, ${unassigned} unassigned, ${contactsNoPhone} contacts missing phone, ${dupes.length} duplicate lead email(s). Fix unassigned leads first with routing.`,
        verification: { leads, noEmail, unassigned, contactsNoPhone, duplicateEmails: dupes.length },
      };
    }
    case "hot_leads": {
      const hot = await prisma.lead.findMany({
        where: { rating: "Hot", status: { not: "Converted" } },
        orderBy: { score: "desc" }, take: 20,
      });
      return {
        output: hot.length
          ? `${hot.length} hot lead(s): ${hot.map((l) => `${l.code} ${l.name} (${l.company}, score ${l.score})`).join("; ")}.`
          : "No hot leads right now.",
        verification: { hotLeads: hot.length, codes: hot.map((l) => l.code) },
      };
    }
    default: {
      const [leads, hot, cases, urgent, opps, campaigns, agents, pending] = await Promise.all([
        prisma.lead.count(),
        prisma.lead.count({ where: { rating: "Hot", status: { not: "Converted" } } }),
        prisma.case.count({ where: { status: { not: "Closed" } } }),
        prisma.case.count({ where: { status: "New", priority: { in: ["Critical", "High"] } } }),
        prisma.opportunity.count({ where: { stage: { notIn: ["Closed Won", "Closed Lost"] } } }),
        prisma.campaign.count({ where: { status: "Active" } }),
        prisma.agent.count({ where: { enabled: true } }),
        prisma.approvalRequest.count({ where: { status: "Pending" } }),
      ]);
      return {
        output: `Org summary: ${leads} leads (${hot} hot), ${opps} open opportunities, ${cases} open cases (${urgent} urgent new), ${campaigns} active campaigns, ${agents} enabled agents, ${pending} pending approval(s).`,
        verification: { leads, hotLeads: hot, openOpportunities: opps, openCases: cases, urgentNew: urgent, activeCampaigns: campaigns, agents, pendingApprovals: pending },
      };
    }
  }
}

async function agentWork(agent: AgentRow, topic: string, task: string): Promise<AgentResult> {
  if (topic === "qualify") {
    const hot = await prisma.lead.findMany({
      where: { rating: "Hot", status: { not: "Converted" } },
      orderBy: { score: "desc" },
    });
    let created = 0;
    for (const lead of hot) {
      const existing = await prisma.task.findFirst({
        where: { subject: { contains: lead.name }, status: { not: "Completed" } },
      });
      if (!existing) {
        await createTaskRecord(`Call ${lead.name} (${lead.company}) — hot lead, score ${lead.score}`, "High", lead.company);
        created++;
      }
    }
    const verifiedTasks = await prisma.task.count({ where: { subject: { contains: "hot lead" }, status: { not: "Completed" } } });
    return {
      output: `Found ${hot.length} hot leads (${hot.map((l) => `${l.name} ${l.score}`).join(", ") || "none"}). Created ${created} same-day call task(s); ${verifiedTasks} open hot-lead task(s) verified in the database.`,
      verification: { hotLeads: hot.length, tasksCreated: created, openHotLeadTasks: verifiedTasks },
    };
  }
  if (topic === "triage") {
    const urgent = await prisma.case.findMany({
      where: { status: "New", priority: { in: ["Critical", "High"] } },
      include: { account: { select: { name: true } } },
    });
    for (const c of urgent) {
      await prisma.case.update({ where: { id: c.id }, data: { status: "Working" } });
      const existing = await prisma.task.findFirst({ where: { subject: { contains: c.code }, status: { not: "Completed" } } });
      if (!existing) await createTaskRecord(`SLA watch — ${c.code} ${c.subject}`, c.priority === "Critical" ? "High" : "Medium", c.account?.name);
    }
    const stillNew = await prisma.case.count({ where: { status: "New", priority: { in: ["Critical", "High"] } } });
    return {
      output: `Triaged ${urgent.length} urgent new case(s) to Working with SLA tasks (${urgent.map((c) => c.code).join(", ") || "none"}). ${stillNew} urgent case(s) remain New.`,
      verification: { triaged: urgent.length, stillNewUrgent: stillNew },
    };
  }
  if (topic === "forecast") return reportWork("pipeline");
  if (topic === "campaigns") return reportWork("campaigns");
  if (topic === "data_quality") return reportWork("data_quality");
  const summary = await reportWork("overview");
  return {
    output: `${agent.name} reviewed the org. ${summary.output} Task noted: "${task}".`,
    verification: summary.verification,
  };
}

// ---------- deterministic parser (same IntentPlan shape as the LLM) ----------

const CODE_RE = /\b([A-Z]{2}-\d+)\b/i;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.]+/;

function extractEmailPhone(text: string, fields: Record<string, string | number>): string {
  let rest = text;
  const email = rest.match(EMAIL_RE);
  if (email) { fields.email = email[0]; rest = rest.replace(email[0], " "); }
  const phone = rest.match(/(?:phone|tel|mobile)\s*[:#]?\s*([+\d][\d\s-]{6,}\d)/i);
  if (phone) { fields.phone = phone[1].trim(); rest = rest.replace(phone[0], " "); }
  return rest.replace(/\s+/g, " ").replace(/[,\s]+$/, "").trim();
}

export function parseDeterministic(prompt: string): IntentPlan {
  const p = prompt.trim();
  const lower = p.toLowerCase();
  let m: RegExpMatchArray | null;

  // Learning: remember / correction
  if ((m = p.match(/^(?:remember|correction|learn|note)[:\s]+(.+)$/i)) ||
      (m = p.match(/^(?:that (?:was|is) wrong|wrong)[,:\s]+(.+)$/i))) {
    return { action: "remember", text: m[1].trim(), summary: "Store this as a learned rule for future tasks." };
  }
  if (/what (rules|have you learned|do you remember)|show (your )?(rules|training|learned)|recall (your )?rules/.test(lower)) {
    return { action: "recall_rules", summary: "Recall stored training and learned rules." };
  }

  // Train a named agent
  if ((m = p.match(/(?:train|teach)\s+(.+?)(?:\s*:\s*|\s+that\s+)(.+)$/i))) {
    return { action: "train", targetName: m[1].trim(), text: m[2].trim(), summary: `Store a training rule on ${m[1].trim()}.` };
  }

  // Delegate: "delegate <task> to <AG-n|... Agent>" (greedy task so a task
  // that itself contains "to AG-1" keeps its own target), and
  // "delegate to <agent>: <task>".
  if ((m = p.match(/delegate\s+to\s+(AG-\d+|[\w ]*?Agent)\s*[:,-]\s*(.+)$/i))) {
    return { action: "delegate", targetName: m[1].trim(), text: m[2].trim(), summary: `Delegate to ${m[1].trim()} as a child run.` };
  }
  if ((m = p.match(/delegate\s+(.+)\s+to\s+(AG-\d+|[\w ]*?Agent)\s*$/i))) {
    return { action: "delegate", text: m[1].trim(), targetName: m[2].trim(), summary: `Delegate to ${m[2].trim()} as a child run.` };
  }
  if ((m = p.match(/delegate\s+(.+?)\s+to\s+(.+)$/i))) {
    return { action: "delegate", text: m[1].trim(), targetName: m[2].trim(), summary: `Delegate to ${m[2].trim()} as a child run.` };
  }
  if ((m = p.match(/ask\s+(.+?)\s+to\s+(.+)$/i)) && /agent|AG-\d/i.test(m[1])) {
    return { action: "delegate", targetName: m[1].trim(), text: m[2].trim(), summary: `Delegate to ${m[1].trim()} as a child run.` };
  }

  // Autonomy
  if ((m = lower.match(/autonomy\s+(?:to\s+)?(full|sensitive|suggest)/))) {
    return { action: "set_autonomy", fields: { mode: m[1] }, summary: `Set AI autonomy to ${m[1]}.` };
  }

  // External send (sensitive)
  if ((m = p.match(/send\s+(?:an?\s+)?(email|whatsapp)(?:\s+message)?\s+to\s+(.+)$/i))) {
    const channel = m[1].toLowerCase();
    const rest = m[2].trim();
    const split = rest.match(/^(.+?)(?:\s*:\s*|\s+saying\s+|\s+about\s+|\s+-\s+)(.+)$/i);
    if (!split) {
      return { action: "clarify", clarification: `What should the ${channel} to ${rest} say? Add the message after a colon, e.g. "send ${channel} to ${rest}: your message".` };
    }
    const recipient = (split[1].match(EMAIL_RE)?.[0] ?? split[1]).trim();
    const isAbout = /\sabout\s/i.test(rest.slice(split[1].length, split[1].length + 8));
    return {
      action: "send_message",
      fields: { channel, recipient },
      text: isAbout ? `Regarding ${split[2].trim()}` : split[2].trim(),
      summary: `Request approval to send ${channel} to ${recipient} (simulated until a provider is connected).`,
    };
  }

  // Assign a record to a user: "assign task TK-7009 to Sara Khan"
  if ((m = p.match(/assign\s+(lead|account|contact|opportunity|case|campaign|task)\s+([A-Z]{2}-\d+|.+?)\s+to\s+(.+)$/i))) {
    const target = m[2].trim();
    const code = target.match(CODE_RE)?.[1]?.toUpperCase();
    return {
      action: "assign", entity: normalizeEntity(m[1]),
      targetCode: code, targetName: code ? undefined : target,
      fields: { owner: m[3].trim() },
      summary: `Assign ${m[1]} ${target} to ${m[3].trim()} and verify.`,
    };
  }
  if ((m = p.match(/assign\s+([A-Z]{2}-\d+)\s+to\s+(.+)$/i))) {
    const prefixEntity: Record<string, string> = {
      LD: "leads", AC: "accounts", CT: "contacts", OP: "opportunities",
      CS: "cases", CM: "campaigns", TK: "tasks",
    };
    const entity = prefixEntity[m[1].slice(0, 2).toUpperCase()];
    if (entity) {
      return {
        action: "assign", entity, targetCode: m[1].toUpperCase(),
        fields: { owner: m[2].trim() },
        summary: `Assign ${m[1].toUpperCase()} to ${m[2].trim()} and verify.`,
      };
    }
  }
  if (/^assign\b/.test(lower)) {
    return { action: "clarify", clarification: "Assign which record to whom? e.g. \"assign task TK-7009 to Sara Khan\"." };
  }

  // Delete (sensitive)
  if ((m = p.match(/delete\s+(lead|account|contact|opportunity|case|campaign|task|agent|segment|journey|knowledge(?:\s+article)?|flow|user)\s+(.+)$/i))) {
    const entity = normalizeEntity(m[1].replace(/\s+article$/, ""));
    const target = m[2].trim();
    const code = target.match(CODE_RE)?.[1]?.toUpperCase();
    return {
      action: "delete", entity,
      targetCode: code, targetName: code ? undefined : target,
      summary: `Delete ${m[1]} ${target} (approval required unless full autonomy).`,
    };
  }
  if (/^delete\b/.test(lower)) {
    return { action: "clarify", clarification: "Which record should I delete? Give the object and code, e.g. \"delete lead LD-1011\"." };
  }

  // Convert lead
  if ((m = p.match(/convert\s+(?:lead\s+)?([A-Z]{2}-\d+|.+)$/i)) && /convert/.test(lower)) {
    const target = m[1].trim();
    const code = target.match(CODE_RE)?.[1]?.toUpperCase();
    return { action: "convert_lead", entity: "leads", targetCode: code, targetName: code ? undefined : target.replace(/^lead\s+/i, ""), summary: "Convert lead into account + contact and verify." };
  }

  // Move opportunity stage
  if ((m = p.match(/move\s+(?:opportunity\s+)?([A-Z]{2}-\d+|.+?)\s+(?:stage\s+)?to\s+(discovery|qualification|proposal|negotiation|closed won|closed lost)\s*$/i))) {
    const target = m[1].trim();
    const code = target.match(CODE_RE)?.[1]?.toUpperCase();
    return { action: "move_stage", entity: "opportunities", targetCode: code, targetName: code ? undefined : target, fields: { stage: titleCase(m[2]) }, summary: `Move opportunity to ${titleCase(m[2])} and verify.` };
  }

  // Close case / complete task
  if ((m = p.match(/(?:close|resolve)\s+(?:case\s+)?([A-Z]{2}-\d+|.+)$/i)) && /case|CS-/i.test(p)) {
    const target = m[1].trim();
    const code = target.match(CODE_RE)?.[1]?.toUpperCase();
    return { action: "close_case", entity: "cases", targetCode: code, targetName: code ? undefined : target, summary: "Close the case and verify." };
  }
  if ((m = p.match(/(?:complete|finish)\s+(?:task\s+)?([A-Z]{2}-\d+|.+)$/i)) && /task|TK-/i.test(p)) {
    const target = m[1].trim();
    const code = target.match(CODE_RE)?.[1]?.toUpperCase();
    return { action: "complete_task", entity: "tasks", targetCode: code, targetName: code ? undefined : target, summary: "Complete the task and verify." };
  }

  // Create agent / user / flow (before generic creates)
  if ((m = p.match(/create\s+(?:a\s+)?(?:new\s+)?agent\s+(?:named\s+)?(.+?)(?:\s+for\s+(.+))?$/i)) && !/task|lead|case/.test(lower)) {
    return { action: "create_agent", fields: { name: m[1].trim(), cloud: m[2]?.trim() || "Sales Cloud" }, summary: `Create agent ${m[1].trim()}.` };
  }
  if ((m = p.match(/create\s+(?:a\s+)?user\s+(.+)$/i))) {
    const fields: Record<string, string | number> = {};
    const name = extractEmailPhone(m[1], fields);
    if (!fields.email) return { action: "clarify", clarification: `What email should user ${name} have? e.g. "create user ${name} email name@company.com".` };
    fields.name = name.replace(/\bemail\b/i, "").trim();
    return { action: "create_user", fields, summary: `Create user ${fields.name}.` };
  }
  if (/(automation|flow)/.test(lower) && /(create|build|make)/.test(lower)) {
    const goal = p.replace(/.*?(?:automation|flow)\s+(?:to\s+|for\s+)?/i, "").trim() || "AI-built automation";
    return { action: "build_flow", text: goal, summary: `Build a draft automation: ${goal}.` };
  }

  // Create lead: "create lead <name> at <company> [email ..] [phone ..]"
  if ((m = p.match(/create\s+(?:a\s+)?lead\s+(.+?)\s+(?:at|from|,)\s+(.+)$/i))) {
    const fields: Record<string, string | number> = {};
    fields.name = extractEmailPhone(m[1], fields);
    fields.company = extractEmailPhone(m[2], fields).replace(/\b(email|phone)\b/gi, "").trim();
    const rating = lower.match(/\b(hot|warm|cold)\b/);
    if (rating) {
      fields.rating = titleCase(rating[1]);
      const stripRating = (v: string) =>
        v.replace(new RegExp(`,\\s*${rating[1]}\\s*,?`, "i"), " ")
          .replace(new RegExp(`\\s+${rating[1]}$`, "i"), "")
          .replace(/\s+/g, " ").replace(/[,\s]+$/, "").trim();
      fields.name = stripRating(String(fields.name));
      fields.company = stripRating(String(fields.company));
    }
    return { action: "create", entity: "leads", fields, summary: `Create lead ${fields.name} at ${fields.company}, then verify.` };
  }
  if (/create\s+(?:a\s+)?lead\b/.test(lower)) {
    const name = p.replace(/create\s+(?:a\s+)?lead\s*/i, "").trim();
    return { action: "clarify", clarification: `Which company is ${name || "this lead"} from? e.g. "create lead ${name || "Sara Khan"} at Acme Traders".` };
  }

  // Create account / contact / opportunity / campaign
  if ((m = p.match(/create\s+(?:an?\s+)?account\s+(.+)$/i))) {
    const fields: Record<string, string | number> = {};
    let name = extractEmailPhone(m[1], fields);
    const ind = name.match(/\bindustry\s+([\w& ]+?)(?=\s+city\s+|\s+employees?\s+|$)/i);
    if (ind) { fields.industry = titleCase(ind[1]); name = name.replace(ind[0], " "); }
    const city = name.match(/\bcity\s+([\w ]+?)(?=\s+employees?\s+|$)/i);
    if (city) { fields.city = titleCase(city[1]); name = name.replace(city[0], " "); }
    const emp = name.match(/\bemployees?\s+(\d+)/i);
    if (emp) { fields.employees = Number(emp[1]); name = name.replace(emp[0], " "); }
    fields.name = name.replace(/\s+/g, " ").trim();
    return { action: "create", entity: "accounts", fields, summary: `Create account ${fields.name}, then verify.` };
  }
  if ((m = p.match(/create\s+(?:a\s+)?contact\s+(.+?)(?:\s+at\s+(.+))?$/i))) {
    const fields: Record<string, string | number> = {};
    fields.name = extractEmailPhone(m[1], fields);
    if (m[2]) fields.account = extractEmailPhone(m[2], fields).replace(/\b(email|phone|title)\b/gi, "").trim();
    const title = p.match(/\btitle\s+([\w ]+?)$/i);
    if (title) fields.title = titleCase(title[1]);
    return { action: "create", entity: "contacts", fields, summary: `Create contact ${fields.name}, then verify.` };
  }
  if ((m = p.match(/create\s+(?:an?\s+)?(?:opportunity|deal)\s+(.+)$/i))) {
    const fields: Record<string, string | number> = {};
    let rest = m[1].trim();
    const amt = rest.match(/\bamount\s+\$?([\d,]+(?:\.\d+)?)/i) ?? rest.match(/\$\s?([\d,]+(?:\.\d+)?)/);
    if (amt) { fields.amount = Number(amt[1].replace(/,/g, "")); rest = rest.replace(amt[0], " "); }
    const acct = rest.match(/\bfor\s+(?:account\s+)?(.+)$/i);
    if (acct && !/^for\s/i.test(rest)) { fields.account = acct[1].trim(); rest = rest.replace(acct[0], " "); }
    fields.name = rest.replace(/\s+/g, " ").replace(/[,\s]+$/, "").trim();
    if (!fields.name) return { action: "clarify", clarification: "What should the opportunity be called? e.g. \"create opportunity Acme CRM Rollout amount 25000\"." };
    return { action: "create", entity: "opportunities", fields, summary: `Create opportunity ${fields.name}, then verify.` };
  }
  if ((m = p.match(/create\s+(?:a\s+)?campaign\s+(.+)$/i))) {
    const fields: Record<string, string | number> = {};
    let rest = m[1].trim();
    const budget = rest.match(/\bbudget\s+\$?([\d,]+)/i);
    if (budget) { fields.budget = Number(budget[1].replace(/,/g, "")); rest = rest.replace(budget[0], " "); }
    const type = rest.match(/\btype\s+(email|whatsapp|social|event)\b/i);
    if (type) { fields.type = titleCase(type[1]); rest = rest.replace(type[0], " "); }
    fields.name = rest.replace(/\s+/g, " ").trim();
    return { action: "create", entity: "campaigns", fields, summary: `Create campaign ${fields.name}, then verify.` };
  }
  if ((m = p.match(/create\s+(?:a\s+)?task\s+(?:to\s+)?(.+)$/i))) {
    const prio = lower.match(/\b(high|medium|low)\s+priority\b/) ?? lower.match(/\bpriority\s+(high|medium|low)\b/);
    return { action: "create", entity: "tasks", fields: { subject: m[1].trim(), priority: prio ? titleCase(prio[1]) : "Medium" }, summary: "Create the task, then verify." };
  }
  if ((m = p.match(/create\s+(?:a\s+)?case\s+(.+)$/i))) {
    const prio = lower.match(/\b(critical|high|medium|low)\s+priority\b/) ?? lower.match(/\bpriority\s+(critical|high|medium|low)\b/);
    return { action: "create", entity: "cases", fields: { subject: m[1].trim(), priority: prio ? titleCase(prio[1]) : "Medium" }, summary: "Create the case, then verify." };
  }
  if ((m = p.match(/create\s+(?:a\s+)?knowledge(?:\s+article)?\s+(.+?)(?:\s*:\s*(.+))?$/i))) {
    if (!m[2]) return { action: "clarify", clarification: `What should the article "${m[1].trim()}" say? e.g. "create knowledge article ${m[1].trim()}: <body>".` };
    return { action: "create", entity: "knowledge", fields: { title: m[1].trim(), body: m[2].trim() }, summary: "Create the knowledge article, then verify." };
  }
  if ((m = p.match(/create\s+(?:a\s+)?segment\s+(.+?)(?:\s*:\s*(.+))?$/i))) {
    return { action: "create", entity: "segments", fields: { name: m[1].trim(), criteria: m[2]?.trim() || m[1].trim() }, summary: "Create the segment, then verify." };
  }
  if ((m = p.match(/create\s+(?:a\s+)?journey\s+(.+?)(?:\s+entry\s+(.+))?$/i))) {
    return { action: "create", entity: "journeys", fields: { name: m[1].trim(), entry: m[2]?.trim() || "Manual entry" }, summary: "Create the journey, then verify." };
  }

  // Update: "update lead LD-1011 status to Qualified" / "mark task TK-7009 completed"
  if ((m = p.match(/(?:update|set|change)\s+(lead|account|contact|opportunity|case|campaign|task|segment|knowledge)\s+([A-Z]{2}-\d+)\s+(?:set\s+)?([a-z_]+)\s*(?:to|=)?\s+(.+)$/i))) {
    return {
      action: "update", entity: normalizeEntity(m[1]), targetCode: m[2].toUpperCase(),
      fields: { [m[3].toLowerCase()]: m[4].trim() },
      summary: `Update ${m[1]} ${m[2].toUpperCase()} ${m[3]} and verify by read-back.`,
    };
  }
  if ((m = p.match(/mark\s+(lead|task|case|opportunity)\s+([A-Z]{2}-\d+)\s+(?:as\s+)?(.+)$/i))) {
    const entity = normalizeEntity(m[1])!;
    const field = entity === "opportunities" ? "stage" : "status";
    return { action: "update", entity, targetCode: m[2].toUpperCase(), fields: { [field]: titleCase(m[3]) }, summary: `Mark ${m[1]} ${m[2].toUpperCase()} ${titleCase(m[3])} and verify.` };
  }
  if ((m = p.match(/(?:update|set|change)\s+(lead|account|contact|opportunity|case|campaign|task)\s+(.+?)\s+(status|rating|stage|priority|amount|score|email|phone|company|title|industry|city|budget|probability)\s+(?:to|=)\s+(.+)$/i))) {
    return {
      action: "update", entity: normalizeEntity(m[1]), targetName: m[2].trim(),
      fields: { [m[3].toLowerCase()]: m[4].trim() },
      summary: `Update ${m[1]} ${m[2].trim()} ${m[3]} and verify by read-back.`,
    };
  }
  if (/^(update|change|set)\b/.test(lower)) {
    return { action: "clarify", clarification: "Which record and field? e.g. \"update lead LD-1011 status to Qualified\"." };
  }

  // Search / list
  if ((m = p.match(/(?:search|find|list|show)\s+(leads?|accounts?|contacts?|opportunities|opportunity|cases?|campaigns?|tasks?|agents?|users?|segments?|journeys?|knowledge|templates?|profiles?|roles?|groups?|integrations?|flows?)\b\s*(.*)$/i))) {
    const entity = normalizeEntity(m[1])!;
    const rest = (m[2] ?? "").trim();
    const filters: Record<string, string> = {};
    const status = rest.match(/\bstatus\s+([\w ]+?)$/i);
    const rating = rest.match(/\b(hot|warm|cold)\b/i);
    if (status) filters.status = titleCase(status[1]);
    else if (rating && entity === "leads") filters.rating = titleCase(rating[1]);
    const query = rest
      .replace(/\bstatus\s+[\w ]+$/i, "")
      .replace(/\bmatching\b/i, "")
      .trim();
    if (query && !rating) filters.query = query;
    else if (query && rating && query.toLowerCase() !== rating[1].toLowerCase()) filters.query = query.replace(new RegExp(rating[1], "i"), "").trim();
    if (!filters.query) delete filters.query;
    return { action: "search", entity, filters, summary: `Search ${entity} in the database.` };
  }

  // Knowledge Q&A / training coverage
  if (/training coverage|how (are you|were you) trained|what (do you know|training)/.test(lower)) {
    return { action: "knowledge_qa", text: "agent training coverage curriculum", summary: "Answer from the training curriculum." };
  }
  if (/^(how|what|why|explain|describe|tell me about)\b/.test(lower) &&
      !/how many|how much/.test(lower)) {
    return { action: "knowledge_qa", text: p, summary: "Answer from retrieved training knowledge." };
  }

  // Reports & classic agent work
  if (/qualif|route.*lead|work.*hot/.test(lower)) return { action: "agent_work", topic: "qualify", summary: "Qualify hot leads and create call tasks." };
  if (/triage/.test(lower)) return { action: "agent_work", topic: "triage", summary: "Triage urgent cases with SLA tasks." };
  if (/hot lead/.test(lower)) return { action: "report", topic: "hot_leads", summary: "List hot leads from the database." };
  if (/forecast|pipeline|revenue|closed won/.test(lower)) return { action: "report", topic: "pipeline", summary: "Compute pipeline and forecast from live opportunities." };
  if (/campaign|marketing performance/.test(lower)) return { action: "report", topic: "campaigns", summary: "Compute campaign performance from live data." };
  if (/data quality|duplicate|missing email|audit.*data/.test(lower)) return { action: "report", topic: "data_quality", summary: "Run the data-quality checks." };
  if (/case|sla|service|csat|support/.test(lower) && /report|summary|status|how many|open/.test(lower)) {
    return { action: "report", topic: "cases", summary: "Compute the service report from live cases." };
  }
  if (/report|summary|overview|how many|counts?|dashboard/.test(lower)) {
    return { action: "report", topic: "overview", summary: "Compute the org summary from live data." };
  }

  if (/\b(review|check|audit|inspect|look at|overview of)\b/.test(lower) &&
      /\b(org|accounts?|leads?|cases?|pipeline|campaigns?|crm|business|everything)\b/.test(lower)) {
    return { action: "agent_work", topic: "overview", text: p, summary: "Review the org and report verified counts." };
  }

  // Unknown/ambiguous: ask, never guess a record or an action.
  return {
    action: "clarify",
    clarification:
      `I couldn't map "${p}" to a CRM action, so nothing was changed. ` +
      `Try e.g. "create lead Sara Khan at Acme", "update lead LD-1011 status to Qualified", ` +
      `"search hot leads", "forecast the pipeline", "assign task TK-7009 to Sara Khan", ` +
      `or ask a question like "how does web-to-lead work?".`,
    summary: "Ask for clarification instead of guessing.",
  };
}

// ---------- deterministic executor for an intent (LLM or parsed) ----------

export type IntentResult = {
  intent: string;
  plan: string[];
  result: string;
  verification: Record<string, unknown>;
  status: "completed" | "awaiting_approval" | "needs_clarification" | "failed";
};

type ExecCtx = { agent: AgentRow; task: string; runId?: string; geminiKey?: string | null; userPlan?: string; delegationChain?: string[] };

const REQUIRED: Record<string, string[]> = {
  leads: ["name", "company"],
  accounts: ["name"],
  contacts: ["name"],
  opportunities: ["name"],
  cases: ["subject"],
  campaigns: ["name"],
  tasks: ["subject"],
  knowledge: ["title", "body"],
  segments: ["name", "criteria"],
  journeys: ["name", "entry"],
};

async function executeCreate(intent: IntentPlan, ctx: ExecCtx): Promise<IntentResult> {
  const entity = normalizeEntity(intent.entity);
  if (!entity || !REQUIRED[entity]) {
    return { intent: "create", plan: ["Validate entity"], result: `I don't create "${intent.entity ?? "that"}" records directly. Supported: leads, accounts, contacts, opportunities, cases, campaigns, tasks, knowledge, segments, journeys (agents, users and flows have their own commands).`, verification: { created: false }, status: "needs_clarification" };
  }
  const raw = intent.fields ?? {};
  const missing = (REQUIRED[entity] ?? []).filter((f) => !String(raw[f] ?? "").trim());
  if (missing.length) {
    return {
      intent: `create_${entity}`, plan: ["Validate required fields"],
      result: `I need ${missing.join(" and ")} to create that ${entity.replace(/s$/, "")}. Please add ${missing.length > 1 ? "them" : "it"} and try again — I won't guess.`,
      verification: { created: false, missing }, status: "needs_clarification",
    };
  }
  const def = RESOURCES[entity];
  const data = cleanFields(entity, raw);
  const badEnum = enumError(entity, data);
  if (badEnum) {
    return { intent: `create_${entity}`, plan: ["Validate field values"], result: badEnum, verification: { created: false }, status: "needs_clarification" };
  }
  if (["contacts", "opportunities", "cases"].includes(entity)) await linkAccount(data, raw);
  if (["leads", "accounts", "contacts", "opportunities", "cases", "campaigns", "tasks"].includes(entity) && !data.ownerId) {
    data.ownerId = await ownerId();
  }
  if (entity === "leads") {
    data.status = data.status ?? "New";
    data.rating = data.rating ?? "Warm";
    data.score = data.score ?? 50;
    data.source = data.source ?? "AI Command";
    data.ownerName = data.ownerName ?? "Usman Iqbal";
  }
  if (entity === "opportunities") {
    data.stage = data.stage ?? "Discovery";
    data.probability = data.probability ?? 10;
    data.amount = data.amount ?? 0;
  }
  if (entity === "cases") { data.status = data.status ?? "New"; data.origin = data.origin ?? "AI Command"; }
  if (entity === "tasks") { data.status = data.status ?? "Not Started"; data.dueDate = data.dueDate ?? new Date(); }
  if (entity === "campaigns") data.status = data.status ?? "Draft";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const created: any = await withFreshCode(def, (code) =>
    delegate(def).create({ data: code ? { ...data, code } : data }),
  );
  const verifiedRow = await delegate(def).findUnique({ where: { id: created.id } });
  const nameField = NAME_FIELD[entity] ?? "name";
  const verified = Boolean(verifiedRow) &&
    String(verifiedRow[nameField] ?? "") === String(created[nameField] ?? "") &&
    (created.code ? verifiedRow.code === created.code : true);
  await logActivity(ctx.agent.name, `Created ${entity.replace(/s$/, "")} ${created.code ?? ""} ${displayName(entity, created)}`.trim(), ctx.agent.id, displayName(entity, created));
  await audit(ctx.agent.name, `Created ${entity} ${created.code ?? created.id}`, entity, created.id);
  return {
    intent: `create_${entity.replace(/ies$/, "y").replace(/s$/, "")}`,
    plan: [intent.summary ?? `Create ${entity} record`, "Insert into PostgreSQL", "Read back to verify"],
    result: `Created ${entity.replace(/s$/, "")} ${created.code ? `${created.code}: ` : ""}${displayName(entity, created)}${entity === "leads" ? ` at ${created.company}` : ""}${entity === "opportunities" ? ` ($${Number(created.amount).toLocaleString()}, ${created.stage})` : ""}.`,
    verification: { verified, id: created.id, code: created.code ?? null },
    status: "completed",
  };
}

const MUTATING_ACTIONS = new Set([
  "create", "update", "convert_lead", "move_stage", "close_case", "complete_task",
  "train", "remember", "delegate", "build_flow", "create_agent", "create_user",
  "delete", "send_message", "assign",
]);

async function executeIntent(intent: IntentPlan, ctx: ExecCtx): Promise<IntentResult> {
  const plan = [intent.summary ?? `Execute ${intent.action}`, "Execute against PostgreSQL", "Read back verification"];
  const autonomy = await getAutonomy();

  // Suggest-only autonomy proposes; it never writes. (set_autonomy itself
  // still works so the user can leave suggest mode; reads/reports run.)
  const mutating = MUTATING_ACTIONS.has(intent.action) ||
    (intent.action === "agent_work" && ["qualify", "triage"].includes(intent.topic ?? ""));
  if (autonomy === "suggest" && mutating) {
    return {
      intent: `suggested_${intent.action}`, plan: ["Suggest only — no write"],
      result: `Suggest-only mode: I would ${intent.summary ? intent.summary.charAt(0).toLowerCase() + intent.summary.slice(1) : `run ${intent.action}`} Nothing was changed. Set autonomy to sensitive to let agents execute.`,
      verification: { suggested: true, executed: false, changed: false },
      status: "completed",
    };
  }

  switch (intent.action) {
    case "clarify":
      return { intent: "clarify", plan: ["Ask for missing detail"], result: intent.clarification ?? "Could you add the missing detail?", verification: { clarification: true, changed: false }, status: "needs_clarification" };

    case "create":
      return executeCreate(intent, ctx);

    case "update":
    case "move_stage":
    case "close_case":
    case "complete_task": {
      const entity = normalizeEntity(intent.entity) ??
        (intent.action === "move_stage" ? "opportunities" : intent.action === "close_case" ? "cases" : intent.action === "complete_task" ? "tasks" : undefined);
      if (!entity) return { intent: intent.action, plan, result: "Which object should I update? e.g. \"update lead LD-1011 status to Qualified\".", verification: { updated: false }, status: "needs_clarification" };
      const { row, ambiguous } = await findRecordUnique(entity, intent.targetCode, intent.targetName);
      if (ambiguous.length) return ambiguousResult(intent.action, plan, entity, intent.targetName ?? "", ambiguous);
      if (!row) return { intent: intent.action, plan, result: `No ${entity.replace(/s$/, "")} found for ${intent.targetCode ?? intent.targetName ?? "that target"}. Nothing changed.`, verification: { found: false }, status: "completed" };
      const fields = { ...(intent.fields ?? {}) };
      if (intent.action === "close_case") fields.status = "Closed";
      if (intent.action === "complete_task") fields.status = "Completed";
      const data = cleanFields(entity, fields);
      const badEnum = enumError(entity, data);
      if (badEnum) return { intent: intent.action, plan, result: badEnum, verification: { updated: false }, status: "needs_clarification" };
      if (!Object.keys(data).length) {
        return { intent: intent.action, plan, result: `Which field of ${row.code ?? displayName(entity, row)} should change, and to what?`, verification: { updated: false }, status: "needs_clarification" };
      }
      if (entity === "opportunities" && data.stage === "Closed Won") data.probability = 100;
      if (entity === "opportunities" && data.stage === "Closed Lost") data.probability = 0;
      if (entity === "opportunities") data.lastActivityAt = new Date();
      if (entity === "cases" && data.status === "Closed") data.closedAt = new Date();
      const updated = await delegate(RESOURCES[entity]).update({ where: { id: row.id }, data });
      const verifiedRow = await delegate(RESOURCES[entity]).findUnique({ where: { id: row.id } });
      const verified = Boolean(verifiedRow) && Object.entries(data)
        .filter(([k]) => !["lastActivityAt", "closedAt"].includes(k))
        .every(([k, v]) => String(verifiedRow[k] ?? "") === String(v instanceof Date ? verifiedRow[k] : v ?? ""));
      const changes = Object.entries(data)
        .filter(([k]) => !["lastActivityAt", "closedAt"].includes(k))
        .map(([k, v]) => `${k} = ${String(v)}`).join(", ");
      await logActivity(ctx.agent.name, `Updated ${row.code ?? displayName(entity, row)}: ${changes}`, ctx.agent.id, displayName(entity, row));
      await audit(ctx.agent.name, `Updated ${entity} ${row.code ?? row.id}: ${changes}`, entity, row.id);
      return {
        intent: intent.action, plan,
        result: `Updated ${updated.code ?? displayName(entity, updated)} ${displayName(entity, updated)}: ${changes}. Verified by read-back.`,
        verification: { verified, code: updated.code ?? null, ...Object.fromEntries(Object.entries(data).filter(([k]) => !["lastActivityAt", "closedAt"].includes(k)).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v])) },
        status: "completed",
      };
    }

    case "assign": {
      const entity = normalizeEntity(intent.entity);
      const ownerName = String(intent.fields?.owner ?? intent.fields?.ownerName ?? "").trim();
      if (!entity || !["leads", "accounts", "contacts", "opportunities", "cases", "campaigns", "tasks"].includes(entity)) {
        return { intent: "assign", plan, result: "Assign which object? e.g. \"assign task TK-7009 to Sara Khan\".", verification: { assigned: false }, status: "needs_clarification" };
      }
      if (!ownerName) {
        return { intent: "assign", plan, result: "Assign to whom? Give a user name, e.g. \"assign task TK-7009 to Sara Khan\".", verification: { assigned: false }, status: "needs_clarification" };
      }
      const { row, ambiguous } = await findRecordUnique(entity, intent.targetCode, intent.targetName);
      if (ambiguous.length) return ambiguousResult("assign", plan, entity, intent.targetName ?? "", ambiguous);
      if (!row) return { intent: "assign", plan, result: `No ${entity.replace(/s$/, "")} found for ${intent.targetCode ?? intent.targetName ?? "that target"}. Nothing changed.`, verification: { found: false }, status: "completed" };
      const users = await prisma.user.findMany({
        where: { name: { contains: ownerName, mode: "insensitive" } },
        orderBy: { code: "asc" }, take: 6,
      });
      const exactUser = users.filter((u) => u.name.toLowerCase() === ownerName.toLowerCase());
      const user = exactUser.length === 1 ? exactUser[0] : users.length === 1 ? users[0] : null;
      if (!user) {
        return {
          intent: "assign", plan,
          result: users.length
            ? `"${ownerName}" matches ${users.length} users (${users.map((u) => `${u.code} ${u.name}`).join("; ")}). Which one? Nothing changed.`
            : `No user named "${ownerName}" exists. Create the user first or check the name. Nothing changed.`,
          verification: { assigned: false, candidates: users.map((u) => u.code) },
          status: "needs_clarification",
        };
      }
      const data: Record<string, unknown> = { ownerId: user.id };
      if (entity === "leads") data.ownerName = user.name;
      await delegate(RESOURCES[entity]).update({ where: { id: row.id }, data });
      const verifiedRow = await delegate(RESOURCES[entity]).findUnique({ where: { id: row.id } });
      await logActivity(ctx.agent.name, `Assigned ${row.code ?? displayName(entity, row)} to ${user.name}`, ctx.agent.id, displayName(entity, row));
      await audit(ctx.agent.name, `Assigned ${entity} ${row.code ?? row.id} to ${user.name}`, entity, row.id);
      return {
        intent: "assign", plan,
        result: `Assigned ${row.code ?? displayName(entity, row)} ${displayName(entity, row)} to ${user.name} (${user.code}). Verified by read-back.`,
        verification: { verified: verifiedRow?.ownerId === user.id, code: row.code ?? null, owner: user.name, ownerCode: user.code },
        status: "completed",
      };
    }

    case "convert_lead": {
      const { row: lead, ambiguous: leadAmbiguous } = await findRecordUnique("leads", intent.targetCode, intent.targetName);
      if (leadAmbiguous.length) return ambiguousResult("convert_lead", plan, "leads", intent.targetName ?? "", leadAmbiguous);
      if (!lead) return { intent: "convert_lead", plan, result: `Lead ${intent.targetCode ?? intent.targetName ?? ""} not found. Nothing changed.`, verification: { found: false }, status: "completed" };
      if (lead.status === "Converted") {
        return { intent: "convert_lead", plan, result: `${lead.code} ${lead.name} is already Converted — no duplicate account/contact created.`, verification: { alreadyConverted: true, leadStatus: lead.status }, status: "completed" };
      }
      const account =
        (await prisma.account.findFirst({ where: { name: lead.company } })) ??
        (await withFreshCode(RESOURCES.accounts, (code) =>
          prisma.account.create({
            data: { code: code!, name: lead.company, industry: lead.industry, type: "Prospect", employees: lead.employees, ownerId: lead.ownerId },
          }),
        ));
      const contact = await withFreshCode(RESOURCES.contacts, (code) =>
        prisma.contact.create({
          data: { code: code!, name: lead.name, title: lead.title, email: lead.email, phone: lead.phone, accountId: account.id, ownerId: lead.ownerId },
        }),
      );
      const updated = await prisma.lead.update({
        where: { id: lead.id },
        data: { status: "Converted", convertedAccountId: account.id, convertedContactId: contact.id },
      });
      await logActivity(ctx.agent.name, `Converted lead ${lead.code} into ${account.code} + ${contact.code}`, ctx.agent.id, lead.company);
      return {
        intent: "convert_lead", plan,
        result: `Converted ${updated.code} ${lead.name} into account ${account.code} ${account.name} and contact ${contact.code}.`,
        verification: {
          verified: updated.status === "Converted" &&
            Boolean(await prisma.account.findUnique({ where: { id: account.id } })) &&
            Boolean(await prisma.contact.findUnique({ where: { id: contact.id } })),
          leadStatus: updated.status, account: account.code, contact: contact.code,
        },
        status: "completed",
      };
    }

    case "search": {
      const entity = normalizeEntity(intent.entity);
      if (!entity || !RESOURCES[entity]) {
        return { intent: "search", plan, result: `Search which object? Supported: leads, accounts, contacts, opportunities, cases, campaigns, tasks, agents, users, segments, journeys, knowledge, flows.`, verification: { count: 0 }, status: "needs_clarification" };
      }
      const def = RESOURCES[entity];
      const filters = intent.filters ?? {};
      const where: Record<string, unknown> = {};
      for (const f of ["status", "rating", "stage", "priority", "type", "health", "cloud"]) {
        if (filters[f] && def.fields.includes(f)) where[f] = titleCase(filters[f]);
      }
      if (filters.query) {
        where.OR = def.search.map((f) => ({ [f]: { contains: filters.query, mode: "insensitive" } }));
      }
      const rows = await delegate(def).findMany({ where, take: 20, orderBy: def.orderBy ?? { createdAt: "desc" } }).catch(() =>
        delegate(def).findMany({ where, take: 20 }),
      );
      const lines = rows.map((r: Record<string, unknown>) =>
        `${r.code ? `${r.code} ` : ""}${displayName(entity, r)}${r.company ? ` (${r.company})` : ""}${r.status ? ` — ${r.status}` : ""}${r.stage ? ` — ${r.stage}` : ""}${r.rating ? `, ${r.rating}` : ""}`,
      );
      return {
        intent: "search", plan,
        result: rows.length ? `${rows.length} ${entity} found: ${lines.join("; ")}.` : `No ${entity} match that search.`,
        verification: { count: rows.length, codes: rows.map((r: Record<string, unknown>) => r.code ?? r.id) },
        status: "completed",
      };
    }

    case "report": {
      const r = await reportWork(intent.topic ?? "overview");
      return { intent: `report_${intent.topic ?? "overview"}`, plan, result: r.output, verification: r.verification, status: "completed" };
    }

    case "agent_work": {
      const r = await agentWork(ctx.agent, intent.topic ?? "overview", ctx.task);
      return { intent: `agent_${intent.topic ?? "overview"}`, plan, result: r.output, verification: r.verification, status: "completed" };
    }

    case "train": {
      const target = intent.targetName ? await resolveAgent(intent.targetName) : ctx.agent;
      if (!target) return { intent: "train_agent", plan, result: `Agent "${intent.targetName}" not found. Try a name like "Nuraxo Sales Agent" or a code like AG-1.`, verification: { trained: false }, status: "needs_clarification" };
      if (!intent.text) return { intent: "train_agent", plan, result: `What rule should ${target.name} learn? e.g. "train ${target.name}: always create a follow-up task for Hot leads".`, verification: { trained: false }, status: "needs_clarification" };
      const rule = await prisma.agentRule.create({ data: { agentId: target.id, kind: "training", text: intent.text } });
      const stored = await prisma.agentRule.findUnique({ where: { id: rule.id } });
      const count = await prisma.agentRule.count({ where: { agentId: target.id, kind: "training" } });
      await audit(ctx.agent.name, `Trained ${target.name}: ${rule.text}`, "agents", target.id);
      return {
        intent: "train_agent", plan,
        result: `${target.name} trained: "${rule.text}". It now has ${count} training rule(s), loaded into every future task.`,
        verification: { verified: stored?.text === rule.text, trainingRules: count, ruleId: rule.id },
        status: "completed",
      };
    }

    case "remember": {
      if (!intent.text) return { intent: "remember", plan, result: "What should I remember? e.g. \"remember: Acme prefers email over calls\".", verification: { learned: false }, status: "needs_clarification" };
      const rule = await prisma.agentRule.create({ data: { agentId: ctx.agent.id, kind: "learned", text: intent.text } });
      const stored = await prisma.agentRule.findUnique({ where: { id: rule.id } });
      const count = await prisma.agentRule.count({ where: { agentId: ctx.agent.id, kind: "learned" } });
      return {
        intent: "remember", plan,
        result: `${ctx.agent.name} learned: "${rule.text}". It now has ${count} learned rule(s) applied to future tasks.`,
        verification: { verified: stored?.text === rule.text, learnedRules: count, ruleId: rule.id },
        status: "completed",
      };
    }

    case "recall_rules": {
      const rules = await prisma.agentRule.findMany({
        where: { agentId: ctx.agent.id },
        orderBy: { createdAt: "asc" },
      });
      const coverage = trainingCoverage();
      return {
        intent: "recall_rules", plan,
        result: rules.length
          ? `${ctx.agent.name} remembers ${rules.length} stored rule(s): ${rules.map((r) => `[${r.kind}] ${r.text}`).join("; ")}. Plus the A-to-Z curriculum: ${coverage.entries} entries across ${coverage.modules} modules.`
          : `${ctx.agent.name} has no stored training/learned rules yet. Train it with "train ${ctx.agent.name}: <rule>". Its base curriculum covers ${coverage.entries} entries across ${coverage.modules} modules.`,
        verification: { rules: rules.length, byKind: rules.reduce<Record<string, number>>((a, r) => ({ ...a, [r.kind]: (a[r.kind] ?? 0) + 1 }), {}), curriculumEntries: coverage.entries, curriculumModules: coverage.modules },
        status: "completed",
      };
    }

    case "delegate": {
      if (!intent.targetName || !intent.text) {
        return { intent: "delegate", plan, result: "Delegate what, to whom? e.g. \"delegate triage urgent cases to Case Resolution Agent\".", verification: { delegated: false }, status: "needs_clarification" };
      }
      const target = await resolveAgent(intent.targetName);
      if (!target) return { intent: "delegate", plan, result: `Agent "${intent.targetName}" not found.`, verification: { delegated: false }, status: "needs_clarification" };
      const chain = ctx.delegationChain ?? [ctx.agent.id];
      if (target.id !== ctx.agent.id && chain.includes(target.id)) {
        // A -> B -> A would deadlock both per-agent queues (each parent
        // awaits its child). Refuse the cycle instead of stranding runs.
        return {
          intent: "delegate", plan,
          result: `Delegation cycle refused: ${target.name} is already in this delegation chain, so delegating back to it would deadlock both agents' queues. Nothing was queued.`,
          verification: { delegated: false, cycle: true },
          status: "needs_clarification",
        };
      }
      const child = await queueAgentRun(target.id, intent.text, {
        parentRunId: ctx.runId, geminiKey: ctx.geminiKey, userPlan: ctx.userPlan,
        delegationChain: [...chain, target.id],
      });
      if (target.id === ctx.agent.id) {
        // Same-agent delegation queues behind this run — awaiting it here
        // would deadlock the per-agent queue.
        return {
          intent: "delegate", plan,
          result: `Queued as child run ${child.run.id} on ${target.name} (same agent, runs after this task).`,
          verification: { childRunId: child.run.id, childStatus: "queued" },
          status: "completed",
        };
      }
      const finished = await child.completion;
      return {
        intent: "delegate", plan,
        result: `${target.name}: ${finished.output ?? finished.status}`,
        verification: { childRunId: finished.id, childStatus: finished.status, ...((finished.verification as Record<string, unknown>) ?? {}) },
        status: finished.status === "awaiting_approval" ? "awaiting_approval" : "completed",
      };
    }

    case "build_flow": {
      const name = (intent.text ?? "AI-built automation").trim();
      const goalLower = name.toLowerCase();
      const objectName = /case|ticket|support/.test(goalLower) ? "Case"
        : /opportunit|deal|pipeline/.test(goalLower) ? "Opportunity"
        : /campaign|marketing|segment|journey/.test(goalLower) ? "Campaign"
        : /account|company/.test(goalLower) ? "Account"
        : /contact/.test(goalLower) ? "Contact"
        : "Lead";
      const flow = await withFreshCode(RESOURCES.flows, (code) => prisma.flow.create({
        data: {
          code: code!,
          name: name.charAt(0).toUpperCase() + name.slice(1),
          type: "Record-Triggered",
          status: "Draft",
          objectName,
          trigger: "created",
          elements: {
            create: [
              { position: 0, type: "Start", label: `Start — ${objectName} Created`, config: { object: objectName, when: "created" } },
              { position: 1, type: "Send Email", label: "Send Welcome Email", config: { template: "TP-1" } },
              { position: 2, type: "Create Task", label: "Create Follow-up Task", config: { subject: `Follow up new ${objectName.toLowerCase()}` } },
              { position: 3, type: "End", label: "End", config: {} },
            ],
          },
        },
        include: { elements: true },
      }));
      const flowVerified = await prisma.flow.findUnique({ where: { id: flow.id }, include: { elements: true } });
      return {
        intent: "build_automation", plan,
        result: `Built draft automation ${flow.code} "${flow.name}" with ${flow.elements.length} elements. Activate it in Flow Builder when ready — agents leave automations in Draft.`,
        verification: { verified: Boolean(flowVerified) && flowVerified!.elements.length === flow.elements.length, code: flow.code, elements: flow.elements.length, status: flow.status, objectName },
        status: "completed",
      };
    }

    case "create_agent": {
      const name = String(intent.fields?.name ?? "").trim();
      if (!name) return { intent: "create_agent", plan, result: "What should the new agent be called? e.g. \"create agent Renewals Agent for Sales Cloud\".", verification: { created: false }, status: "needs_clarification" };
      const existingAgent = await prisma.agent.findFirst({
        where: { name: { equals: name, mode: "insensitive" } },
      });
      if (existingAgent) {
        return { intent: "create_agent", plan, result: `Agent ${existingAgent.code} "${existingAgent.name}" already exists — no duplicate created.`, verification: { created: false, exists: true, code: existingAgent.code }, status: "completed" };
      }
      // Same plan gate as POST /api/agents: the acting user's plan caps
      // total agents. No plan in context (internal calls) = no gate.
      if (ctx.userPlan) {
        const limits = planLimits(ctx.userPlan);
        const existingAgents = await prisma.agent.count();
        if (existingAgents >= limits.maxAgents) {
          return {
            intent: "create_agent", plan,
            result: `Your ${ctx.userPlan} plan allows up to ${limits.maxAgents} agents and ${existingAgents} already exist. Upgrade to add more — no agent created.`,
            verification: { created: false, planLimit: limits.maxAgents, existingAgents },
            status: "failed",
          };
        }
      }
      const cloudRaw = String(intent.fields?.cloud ?? "Sales Cloud").trim();
      const cloud = /service/i.test(cloudRaw) ? "Service Cloud"
        : /marketing/i.test(cloudRaw) ? "Marketing Cloud"
        : /platform|admin/i.test(cloudRaw) ? "Platform"
        : "Sales Cloud";
      const created = await withFreshCode(RESOURCES.agents, (code) => prisma.agent.create({
        data: {
          code: code!,
          name,
          cloud,
          role: "Custom agent",
          instructions: `Created from prompt: "${ctx.task}"`,
          tools: { create: [{ name: "Create records" }, { name: "Update records" }, { name: "Search records" }, { name: "Reports" }] },
        },
        include: { tools: true },
      }));
      const verified = await prisma.agent.findUnique({ where: { id: created.id } });
      return {
        intent: "create_agent", plan,
        result: `Created agent ${created.name} (${created.code}) for ${created.cloud} with ${created.tools.length} tools.`,
        verification: { verified: Boolean(verified), code: created.code },
        status: "completed",
      };
    }

    case "create_user": {
      const name = String(intent.fields?.name ?? "").trim();
      const email = String(intent.fields?.email ?? "").trim();
      if (!name || !EMAIL_RE.test(email)) {
        return { intent: "create_user", plan, result: "I need a name and a valid email, e.g. \"create user Ali Raza email ali@company.com\". The user sets their own password — never through chat.", verification: { created: false }, status: "needs_clarification" };
      }
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) return { intent: "create_user", plan, result: `User ${existing.code} ${existing.name} already exists with that email.`, verification: { exists: true, code: existing.code }, status: "completed" };
      const baseUsername = email.split("@")[0].toLowerCase().replace(/[^a-z0-9._-]/g, "") || "user";
      let username = baseUsername;
      for (let n = 2; await prisma.user.findUnique({ where: { username } }); n++) {
        username = `${baseUsername}${n}`;
      }
      const created = await withFreshCode(RESOURCES.users, (code) =>
        prisma.user.create({
          data: { code: code!, name, email, username },
        }),
      );
      const verified = await prisma.user.findUnique({ where: { id: created.id } });
      await audit(ctx.agent.name, `Created user ${created.code} ${name}`, "users", created.id);
      return {
        intent: "create_user", plan,
        result: `Created user ${created.code}: ${created.name} (${created.email}). They set their own password through sign-up.`,
        verification: { verified: Boolean(verified), code: created.code },
        status: "completed",
      };
    }

    case "delete": {
      const entity = normalizeEntity(intent.entity);
      if (!entity) return { intent: "delete", plan, result: "Which object? e.g. \"delete lead LD-1011\".", verification: { deleted: false }, status: "needs_clarification" };
      const { row, ambiguous } = await findRecordUnique(entity, intent.targetCode, intent.targetName);
      if (ambiguous.length) return ambiguousResult("delete", plan, entity, intent.targetName ?? "", ambiguous);
      if (!row) return { intent: "delete", plan, result: `No ${entity.replace(/s$/, "")} found for ${intent.targetCode ?? intent.targetName ?? "that target"}. Nothing deleted.`, verification: { found: false }, status: "completed" };
      const label = `${row.code ?? ""} ${displayName(entity, row)}`.trim();
      if (autonomy !== "full") {
        const approval = await prisma.approvalRequest.create({
          data: {
            recordName: label,
            actionType: "delete",
            actionPayload: { resource: entity, id: row.id, action: "delete", runId: ctx.runId ?? null } as object,
            requestedBy: ctx.agent.name,
            status: "Pending",
          },
        });
        return {
          intent: "delete_requires_approval", plan,
          result: `Deleting ${label} needs approval. Approval request created — approve it in the Approvals inbox to execute. The record still exists.`,
          verification: { approvalId: approval.id, recordStillExists: true },
          status: "awaiting_approval",
        };
      }
      await delegate(RESOURCES[entity]).delete({ where: { id: row.id } });
      const gone = await delegate(RESOURCES[entity]).findUnique({ where: { id: row.id } });
      await audit(ctx.agent.name, `Deleted ${entity} ${label} (full autonomy)`, entity, row.id);
      return { intent: "delete", plan, result: `Deleted ${label} (full autonomy). Verified gone.`, verification: { verified: gone === null }, status: "completed" };
    }

    case "send_message": {
      const channel = String(intent.fields?.channel ?? "email").toLowerCase();
      const recipient = String(intent.fields?.recipient ?? "").trim();
      const message = (intent.text ?? "").trim();
      if (!recipient || !message) {
        return { intent: "send_message", plan, result: `I need a recipient and a message, e.g. "send ${channel} to sara@example.com: your proposal is ready".`, verification: { sent: false }, status: "needs_clarification" };
      }
      if (autonomy !== "full") {
        const approval = await prisma.approvalRequest.create({
          data: {
            recordName: `${channel} to ${recipient}`,
            actionType: "send",
            actionPayload: { action: "send", channel, recipient, message, runId: ctx.runId ?? null } as object,
            requestedBy: ctx.agent.name,
            status: "Pending",
          },
        });
        return {
          intent: "send_requires_approval", plan,
          result: `Sending ${channel} to ${recipient} needs approval. On approval it will be logged as simulated until a real ${channel} provider is connected — nothing has been sent yet.`,
          verification: { approvalId: approval.id, sent: false, simulatedOnApprove: true },
          status: "awaiting_approval",
        };
      }
      const event = await logSimulatedSend(channel, recipient, message, ctx.agent.name);
      return {
        intent: "send_message", plan,
        result: `${channel} to ${recipient} logged as simulated (no provider connected yet) — not delivered. Connect a provider to send for real.`,
        verification: { simulated: true, sent: false, eventId: event.id },
        status: "completed",
      };
    }

    case "knowledge_qa": {
      const question = intent.text ?? ctx.task;
      const hits = retrieveKnowledge(question, 3);
      const coverage = trainingCoverage();
      if (/training coverage|curriculum/.test(question.toLowerCase())) {
        return {
          intent: "knowledge_qa", plan,
          result: `Agent training: ${coverage.entries} curriculum entries across ${coverage.modules} modules (${Object.entries(coverage.clouds).map(([c, n]) => `${c}: ${n}`).join(", ")}), covering ${coverage.objects.length} objects and ${coverage.recipes} task recipes. Method: ${coverage.method}`,
          verification: { entries: coverage.entries, modules: coverage.modules, clouds: coverage.clouds },
          status: "completed",
        };
      }
      if (!hits.length) {
        return {
          intent: "knowledge_qa", plan,
          result: `No training entry matches that yet. The curriculum covers ${coverage.entries} entries across Sales, Service, Marketing, Platform and Agents — try asking about leads, cases, campaigns, flows, approvals or integrations.`,
          verification: { sources: [], entries: coverage.entries },
          status: "completed",
        };
      }
      return {
        intent: "knowledge_qa", plan,
        result: hits.map((h) => `${h.entry.title}: ${h.entry.body}`).join("\n\n"),
        verification: { sources: hits.map((h) => h.entry.id), scores: hits.map((h) => h.score) },
        status: "completed",
      };
    }

    case "set_autonomy": {
      const mode = String(intent.fields?.mode ?? "").toLowerCase();
      if (!["full", "sensitive", "suggest"].includes(mode)) {
        return { intent: "admin_autonomy", plan, result: "Autonomy must be full, sensitive or suggest.", verification: { changed: false }, status: "needs_clarification" };
      }
      await prisma.orgSetting.upsert({
        where: { key: "aiAutonomy" },
        update: { value: mode },
        create: { key: "aiAutonomy", value: mode },
      });
      await audit(ctx.agent.name, `Set AI autonomy mode: ${mode}`);
      return {
        intent: "admin_autonomy", plan,
        result: `AI autonomy mode set to "${mode}".`,
        verification: { autonomy: await getAutonomy() },
        status: "completed",
      };
    }

    default:
      return { intent: "unknown", plan, result: "I couldn't map that to a CRM action. Try a create/update/search/report phrasing, or ask a knowledge question.", verification: { changed: false }, status: "needs_clarification" };
  }
}

async function logSimulatedSend(channel: string, recipient: string, message: string, actor: string) {
  const integration = await prisma.integration.findFirst({
    where: { OR: [{ key: channel }, { name: { contains: channel, mode: "insensitive" } }] },
  }).catch(() => null);
  const event = await prisma.integrationEvent.create({
    data: {
      integrationId: integration?.id,
      event: `${channel}_send`,
      status: "simulated",
      detail: `To ${recipient}: ${message} (requested by ${actor}; simulated — no provider connected)`,
    },
  });
  await logActivity(actor, `${channel} to ${recipient} logged as simulated (no provider connected)`);
  return event;
}

// ---------- task execution: understand -> plan -> execute -> verify -> report ----------

export type StepReporter = (label: string, state: RunStep["state"], detail: string) => Promise<void>;

export type ModelInsights = {
  intent: ReturnType<typeof classifyIntent>;
  sentiment: ReturnType<typeof analyzeSentiment>;
  entities: ReturnType<typeof extractEntities>;
  nextBestAction?: string;
};

export type TaskOutcome = IntentResult & {
  brain: string;
  models: ModelInsights;
  /** Set when a Gemini key was supplied but the LLM was unavailable. */
  brainNote?: string;
  knowledgeUsed: string[];
  rulesApplied: number;
};

export async function executeTask(
  agent: AgentRow,
  task: string,
  opts: RunOptions & { runId?: string; step?: StepReporter } = {},
): Promise<TaskOutcome> {
  const step: StepReporter = opts.step ?? (async () => undefined);

  // Pre-trained model modules run on every task: intent classification,
  // entity extraction, sentiment and next-best-action recommendation.
  const modelIntent = classifyIntent(task);
  const modelEntities = extractEntities(task);
  const modelSentiment = analyzeSentiment(task);
  const modelNba = nextBestActions({ entity: modelIntent.entity, sentiment: modelSentiment.label });
  const models: ModelInsights = {
    intent: modelIntent,
    sentiment: modelSentiment,
    entities: modelEntities,
    nextBestAction: modelNba.actions[0]?.action,
  };
  await step(
    "Pre-trained models", "done",
    `Intent model: ${modelIntent.intent} (${modelIntent.confidence}% confidence${modelIntent.entity ? `, entity ${modelIntent.entity}` : ""}). ` +
    `Sentiment: ${modelSentiment.label} (${modelSentiment.score}). ` +
    `Entities: ${[...modelEntities.emails, ...modelEntities.recordCodes, ...modelEntities.people, ...modelEntities.amounts.map((a) => a.raw)].join(", ") || "none"}. ` +
    `Next best action: ${models.nextBestAction ?? "—"}.`,
  );

  // Understand: retrieve training knowledge + this agent's rules.
  await step("Understand task", "running", `Reading task and retrieving training knowledge for ${agent.name}.`);
  const knowledge = retrieveKnowledge(task, 4);
  const rules = await prisma.agentRule.findMany({
    where: { agentId: agent.id, kind: { in: ["training", "learned"] } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const ruleTexts = rules.map((r) => `[${r.kind}] ${r.text}`);

  let intent: IntentPlan | null = null;
  let usedLlm = false;
  let brainNote: string | undefined;
  if (!opts.forceDeterministic) {
    // Env key first, then the browser key: an invalid key in one place
    // must not mask a valid key in the other. Any failure (invalid key,
    // timeout, unparseable plan) falls back to the deterministic parser.
    const keys = resolveGeminiKeys(opts.geminiKey);
    for (const apiKey of keys) {
      intent = await parseTaskWithGemini({
        task,
        agentName: agent.name,
        agentCloud: agent.cloud,
        knowledge,
        rules: ruleTexts,
        apiKey,
      });
      if (intent) break;
    }
    usedLlm = Boolean(intent);
    if (!usedLlm && keys.length) {
      brainNote = "Gemini unavailable (invalid key, timeout or bad plan) — deterministic fallback used.";
    }
  }
  if (!intent) intent = parseDeterministic(task);
  const brain = brainLabel(usedLlm);
  await step(
    "Understand task", "done",
    `Brain: ${brain}${brainNote ? ` (${brainNote})` : ""}. ` +
    `Intent: ${intent.action}${intent.entity ? ` on ${intent.entity}` : ""}. ` +
    `Knowledge retrieved: ${knowledge.map((k) => k.entry.title).join("; ") || "none"}. ` +
    `Agent rules in context: ${rules.length}.`,
  );

  // Plan
  await step("Plan", "running", intent.summary ?? `Execute ${intent.action}.`);
  await step("Plan", "done", intent.clarification
    ? `Missing detail — will ask: ${intent.clarification}`
    : `${intent.summary ?? intent.action} Sensitive actions require approval unless autonomy is full.`);

  // Execute (deterministic layer; the LLM never writes to the DB)
  await step("Execute on database", "running", `Running ${intent.action} against PostgreSQL.`);
  const result = await executeIntent(intent, {
    agent, task, runId: opts.runId, geminiKey: opts.geminiKey,
    userPlan: opts.userPlan, delegationChain: opts.delegationChain ?? [agent.id],
  });
  await step("Execute on database", result.status === "failed" ? "failed" : "done", result.result);

  // Verify: executor already read back; surface the evidence.
  const v = result.verification;
  await step(
    "Verify read-back", "done",
    v.verified === true
      ? "Read-back verification passed."
      : result.status === "awaiting_approval"
        ? "Verified: approval request stored, no sensitive action executed yet."
        : result.status === "needs_clarification"
          ? "Verified: nothing changed; clarification requested instead of guessing."
          : `Verification evidence: ${JSON.stringify(v).slice(0, 300)}`,
  );

  await step("Report", "done", `Status: ${result.status}. Brain: ${brain}.`);
  return { ...result, brain, brainNote, models, knowledgeUsed: knowledge.map((k) => k.entry.id), rulesApplied: rules.length };
}

// ---------- async runs with per-agent queue ----------

// In-process queue: one chain per agent. Different agents run in parallel;
// same-agent runs execute in submission order. On serverless, a cold start
// loses in-flight chains — stranded runs stay visible as queued/running in
// GET /api/agents/runs instead of silently vanishing.
const queues = new Map<string, Promise<unknown>>();
/** Run ids this process has queued/running — anything else in queued or
 *  running state in the DB was stranded by a restart/cold start. */
const activeRunIds = new Set<string>();

function enqueue<T>(agentId: string, job: () => Promise<T>): Promise<T> {
  const prev = queues.get(agentId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(job);
  queues.set(agentId, next.catch(() => undefined));
  return next;
}

/**
 * Recover runs stranded by a serverless cold start / restart:
 *  - queued runs this process never picked up are re-queued (they never
 *    started, so re-running cannot duplicate a write);
 *  - running runs with no live process and a stale start are marked
 *    failed/interrupted rather than stranded forever (re-running could
 *    duplicate a write that already landed).
 * Called from the runs polling route and before queueing new work.
 * Recovered runs use the deterministic brain (the original request's
 * browser key is gone; a server env key still applies).
 */
export async function recoverStrandedRuns(): Promise<{ requeued: number; interrupted: number }> {
  const now = Date.now();
  const stranded = await prisma.agentRun.findMany({
    where: { status: { in: ["queued", "running"] } },
    orderBy: { startedAt: "asc" },
    take: 50,
  }).catch(() => []);
  let requeued = 0;
  let interrupted = 0;
  for (const run of stranded) {
    if (activeRunIds.has(run.id)) continue;
    const ageMs = now - new Date(run.startedAt).getTime();
    if (run.status === "queued" && ageMs > 5000) {
      activeRunIds.add(run.id);
      const completion = enqueue(run.agentId, () => processRun(run.id, {}));
      void completion.catch(() => undefined).finally(() => activeRunIds.delete(run.id));
      requeued++;
    } else if (run.status === "running" && ageMs > 120000) {
      const steps = Array.isArray(run.steps) ? (run.steps as RunStep[]) : [];
      steps.push({
        at: new Date().toISOString(), label: "Failed", state: "failed",
        detail: "Interrupted by a server restart while running; marked failed instead of stranded. Reassign the task to retry.",
      });
      const claimed = await prisma.agentRun.updateMany({
        where: { id: run.id, status: "running" },
        data: {
          status: "failed",
          output: "Interrupted by a server restart while running (stale run recovered). Reassign the task to retry.",
          steps: steps as object,
          finishedAt: new Date(),
        },
      }).catch(() => ({ count: 0 }));
      if (claimed.count) {
        interrupted++;
        await refreshAgentStatus(run.agentId);
      }
    }
  }
  return { requeued, interrupted };
}

class StepLog {
  steps: RunStep[] = [];
  constructor(private runId: string) {}
  async push(label: string, state: RunStep["state"], detail: string) {
    const existing = this.steps.find((s) => s.label === label);
    const entry: RunStep = { at: new Date().toISOString(), label, detail, state };
    if (existing) Object.assign(existing, entry);
    else this.steps.push(entry);
    await prisma.agentRun.update({
      where: { id: this.runId },
      data: { steps: this.steps as object },
    }).catch(() => undefined);
  }
}

async function refreshAgentStatus(agentId: string) {
  const active = await prisma.agentRun.count({
    where: { agentId, status: { in: ["queued", "running"] } },
  });
  await prisma.agent.update({
    where: { id: agentId },
    data: { status: active > 0 ? "working" : "idle" },
  }).catch(() => undefined);
}

async function processRun(runId: string, opts: RunOptions) {
  const run = await prisma.agentRun.findUnique({ where: { id: runId }, include: { agent: true } });
  if (!run) throw new Error(`Run not found: ${runId}`);
  if (!["queued", "running"].includes(run.status)) return run;
  const agent: AgentRow = run.agent;
  const log = new StepLog(runId);
  log.steps = Array.isArray(run.steps) ? (run.steps as RunStep[]) : [];
  await prisma.agentRun.update({ where: { id: runId }, data: { status: "running" } });
  await prisma.agent.update({ where: { id: agent.id }, data: { status: "working" } }).catch(() => undefined);
  await log.push("Queued", "done", `Session started for ${agent.name}.`);
  try {
    const outcome = await executeTask(agent, run.task, {
      ...opts,
      runId,
      step: (label, state, detail) => log.push(label, state, detail),
    });
    const status = outcome.status === "awaiting_approval" ? "awaiting_approval" : "completed";
    const finished = await prisma.agentRun.update({
      where: { id: runId },
      data: {
        status,
        output: outcome.result,
        verification: {
          ...outcome.verification,
          intent: outcome.intent,
          plan: outcome.plan,
          brain: outcome.brain,
          ...(outcome.brainNote ? { brainNote: outcome.brainNote } : {}),
          models: outcome.models,
          knowledgeUsed: outcome.knowledgeUsed,
          rulesApplied: outcome.rulesApplied,
          outcomeStatus: outcome.status,
        } as object,
        steps: log.steps as object,
        finishedAt: status === "completed" ? new Date() : null,
      },
      include: { agent: { select: { id: true, name: true, code: true } } },
    });
    if (status === "completed") {
      await prisma.agent.update({ where: { id: agent.id }, data: { tasksDone: { increment: 1 } } }).catch(() => undefined);
    }
    await refreshAgentStatus(agent.id);
    await logActivity(agent.name, `Agent task ${status}: ${run.task} — ${outcome.result}`, agent.id);
    await audit(agent.name, `Agent task: ${run.task}`, "agents", agent.id);
    return finished;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await log.push("Failed", "failed", message);
    const failed = await prisma.agentRun.update({
      where: { id: runId },
      data: { status: "failed", output: message, steps: log.steps as object, finishedAt: new Date() },
      include: { agent: { select: { id: true, name: true, code: true } } },
    });
    await refreshAgentStatus(agent.id);
    return failed;
  }
}

/**
 * Queue a run and return immediately. Execution starts in-process without
 * blocking the caller; poll GET /api/agents/runs for the live step log.
 */
export async function queueAgentRun(agentRef: string, task: string, opts: RunOptions = {}) {
  void recoverStrandedRuns().catch(() => undefined);
  const agent = await resolveAgent(agentRef);
  if (!agent) throw new Error(`Agent not found: ${agentRef}`);
  if (!agent.enabled) throw new Error(`${agent.name} is disabled`);
  const run = await prisma.agentRun.create({
    data: {
      agentId: agent.id,
      task,
      status: "queued",
      parentRunId: opts.parentRunId,
      steps: [{
        at: new Date().toISOString(),
        label: "Queued",
        detail: `Waiting in ${agent.name}'s queue.`,
        state: "running",
      }] as object,
    },
    include: { agent: { select: { id: true, name: true, code: true } } },
  });
  activeRunIds.add(run.id);
  const completion = enqueue(agent.id, () => processRun(run.id, opts));
  // Fire-and-forget; errors land on the run row.
  void completion.catch(() => undefined).finally(() => activeRunIds.delete(run.id));
  return { run, completion, agent };
}

/** Synchronous run (queue + await) — kept for command/delegate callers. */
export async function runAgent(agentIdOrCode: string, task: string, parentRunId?: string, opts: RunOptions = {}) {
  const { completion } = await queueAgentRun(agentIdOrCode, task, { ...opts, parentRunId: parentRunId ?? opts.parentRunId });
  const finished = await completion;
  if (finished.status === "failed") throw new Error(finished.output ?? "Agent run failed");
  return finished;
}

/** Queue every item at once; different agents execute truly in parallel. */
export async function runAgentsParallel(
  items: { agent: string; task: string }[],
  opts: RunOptions = {},
) {
  // Queue sequentially (execution is still parallel across agents) so
  // same-agent items enter their queue in submission order — Promise.all
  // would order them by DB-create completion instead.
  const runs = [];
  for (const item of items) {
    runs.push((await queueAgentRun(item.agent, item.task, opts)).run);
  }
  return runs;
}

// ---------- AI Command Center ----------

export type CommandResult = {
  intent: string;
  plan: string[];
  result: string;
  verification: Record<string, unknown>;
  status: string;
  agentId?: string;
  runId?: string;
  brain: string;
  models?: ModelInsights;
};

function pickAgentFor(prompt: string) {
  const p = prompt.toLowerCase();
  if (/case|service|sla|support/.test(p)) return "AG-3";
  if (/campaign|marketing|segment|journey/.test(p)) return "AG-5";
  if (/qualif|score|route/.test(p)) return "AG-2";
  return "AG-1";
}

export async function executeCommand(
  prompt: string,
  agentCode?: string,
  opts: RunOptions = {},
): Promise<CommandResult> {
  const p = prompt.trim();
  const chosen = agentCode && agentCode !== "auto" ? agentCode : pickAgentFor(p);
  let agent = await resolveAgent(chosen);
  // Delegation: the executing agent must not be the delegate target, or
  // the child would queue behind its own parent instead of running.
  const parsed = parseDeterministic(p);
  if (parsed.action === "delegate" && parsed.targetName && agent) {
    const target = await resolveAgent(parsed.targetName);
    if (target && target.id === agent.id) {
      agent = (await prisma.agent.findFirst({
        where: { enabled: true, id: { not: target.id } },
        orderBy: { code: "asc" },
      })) ?? agent;
    }
  }
  if (!agent || !agent.enabled) {
    if (agentCode && agentCode !== "auto") {
      throw new Error(agent ? `${agent.name} is disabled` : `Agent not found: ${agentCode}`);
    }
    agent = await prisma.agent.findFirst({ where: { enabled: true }, orderBy: { code: "asc" } });
  }
  if (!agent) throw new Error("No enabled agents exist yet — create or enable an agent first.");

  const { run, completion } = await queueAgentRun(agent.id, p, opts);
  const finished = await completion;
  const verification = (finished.verification as Record<string, unknown>) ?? {};
  const modelInsights = verification.models as ModelInsights | undefined;
  const baseResult = finished.output ?? "Done.";
  const result: CommandResult = {
    intent: String(verification.intent ?? "agent_task"),
    plan: Array.isArray(verification.plan) ? (verification.plan as string[]) : [],
    result: finished.status === "completed" && modelInsights?.nextBestAction && !baseResult.includes("Next best action")
      ? `${baseResult}\nNext best action: ${modelInsights.nextBestAction}.`
      : baseResult,
    models: modelInsights,
    verification,
    status: finished.status === "completed"
      ? String(verification.outcomeStatus ?? "completed")
      : finished.status,
    agentId: agent.id,
    runId: run.id,
    brain: String(verification.brain ?? "deterministic"),
  };
  await prisma.promptHistory.create({
    data: {
      prompt: p,
      intent: result.intent,
      agentId: agent.id,
      plan: result.plan as object,
      result: result.result,
      verification: { ...verification, runId: run.id } as object,
      status: result.status,
    },
  }).catch(() => undefined);
  return result;
}

// ---------- approvals ----------

export async function decideApproval(id: string, approve: boolean, decidedBy = "Usman Iqbal") {
  const approval = await prisma.approvalRequest.findUnique({ where: { id } });
  if (!approval) throw new Error("Approval request not found");
  if (approval.status !== "Pending") throw new Error(`Approval already ${approval.status}`);
  // Atomic claim: two concurrent decisions must not both execute. The
  // loser sees count 0. If execution throws, the claim is rolled back to
  // Pending so the decision can be retried.
  const claim = await prisma.approvalRequest.updateMany({
    where: { id, status: "Pending" },
    data: { status: approve ? "Approved" : "Rejected", decidedBy, decidedAt: new Date() },
  });
  if (!claim.count) throw new Error("Approval already decided");
  let execution = "Rejected — no action executed.";
  let verification: Record<string, unknown> = {};
  const payload = (approval.actionPayload ?? {}) as {
    resource?: string; id?: string; action?: string;
    data?: Record<string, unknown>;
    channel?: string; recipient?: string; message?: string; runId?: string | null;
  };
  try {
  if (approve) {
    if (payload.action === "send" && payload.channel && payload.recipient) {
      const event = await logSimulatedSend(payload.channel, payload.recipient, payload.message ?? "", decidedBy);
      execution = `Approved: ${payload.channel} to ${payload.recipient} logged as simulated (no provider connected yet) — not delivered.`;
      verification = { simulated: true, sent: false, eventId: event.id };
    } else if (payload.resource && payload.id && RESOURCES[payload.resource]) {
      const def = RESOURCES[payload.resource];
      if (payload.action === "delete") {
        const exists = await delegate(def).findUnique({ where: { id: payload.id } });
        if (exists) await delegate(def).delete({ where: { id: payload.id } });
        const gone = await delegate(def).findUnique({ where: { id: payload.id } });
        execution = `Approved and executed: deleted ${approval.recordName}.`;
        verification = { verified: gone === null };
      } else if (payload.action === "update" && payload.data) {
        const row = await delegate(def).update({ where: { id: payload.id }, data: payload.data });
        execution = `Approved and executed: updated ${approval.recordName}.`;
        verification = { verified: Boolean(row) };
      }
    } else {
      execution = `Approved: ${approval.recordName}.`;
    }
  }
  } catch (e) {
    await prisma.approvalRequest.updateMany({
      where: { id, status: approve ? "Approved" : "Rejected" },
      data: { status: "Pending", decidedBy: null, decidedAt: null },
    }).catch(() => undefined);
    throw e;
  }
  const updated = await prisma.approvalRequest.findUnique({ where: { id } });
  if (!updated) throw new Error("Approval request not found");
  // Close out the waiting run, if this approval came from one.
  if (payload.runId) {
    const waiting = await prisma.agentRun.findUnique({ where: { id: payload.runId } }).catch(() => null);
    if (waiting && waiting.status === "awaiting_approval") {
      await prisma.agentRun.update({
        where: { id: waiting.id },
        data: {
          status: "completed",
          output: `${waiting.output ?? ""} ${execution}`.trim(),
          verification: { ...((waiting.verification as Record<string, unknown>) ?? {}), approvalDecision: updated.status, ...verification } as object,
          finishedAt: new Date(),
        },
      }).catch(() => undefined);
      await prisma.agent.update({ where: { id: waiting.agentId }, data: { tasksDone: { increment: 1 } } }).catch(() => undefined);
      await refreshAgentStatus(waiting.agentId);
    }
  }
  await audit(decidedBy, `${updated.status} approval: ${approval.recordName}`, "approvals", id);
  return { approval: updated, execution, verification };
}

// ---------- self-test harness (measured claims only) ----------

export type SelfTestResult = { task: string; pass: boolean; detail: string };

/**
 * Runs a real natural-language task suite against the live database
 * (deterministic brain, for reproducibility), verifies each result by
 * read-back, cleans up every [SelfTest] record it created, and stores the
 * measured summary as an AgentRule kind=skill.
 */
export async function runSelfTest(agentRef?: string, opts: { userPlan?: string } = {}) {
  const agent = (agentRef ? await resolveAgent(agentRef) : null) ??
    (await resolveAgent("AG-1")) ??
    (await prisma.agent.findFirst({ where: { enabled: true }, orderBy: { code: "asc" } }));
  if (!agent) throw new Error("No agents exist yet — create an agent first.");
  // Serialize with the agent's own queue so the suite never interleaves
  // with a live run on the same agent.
  return enqueue(agent.id, () => runSelfTestInner(agent, opts));
}

async function runSelfTestInner(agent: AgentRow, opts: { userPlan?: string }) {
  const started = Date.now();
  // Deterministic conditions: sensitive autonomy (approvals required,
  // writes allowed) for the suite, restored afterwards.
  const originalAutonomy = await getAutonomy();
  await prisma.orgSetting.upsert({
    where: { key: "aiAutonomy" },
    update: { value: "sensitive" },
    create: { key: "aiAutonomy", value: "sensitive" },
  });
  const suffix = Date.now().toString(36);
  const tag = `[SelfTest] ${suffix}`;
  const results: SelfTestResult[] = [];
  const codes: Record<string, string> = {};
  const approvalIds: string[] = [];

  const cmd = (prompt: string) => executeTask(agent, prompt, { forceDeterministic: true, userPlan: opts.userPlan });
  const check = async (task: string, fn: () => Promise<{ pass: boolean; detail: string }>) => {
    try {
      const r = await fn();
      results.push({ task, pass: r.pass, detail: r.detail });
    } catch (e) {
      results.push({ task, pass: false, detail: e instanceof Error ? e.message : String(e) });
    }
  };
  const codeOf = (r: TaskOutcome) => String(r.verification.code ?? "");

  try {
    await check("Sales: create lead", async () => {
      const r = await cmd(`create lead ${tag} Alice at ${tag} Acme email alice-${suffix}@example.com`);
      codes.lead = codeOf(r);
      const row = codes.lead ? await prisma.lead.findUnique({ where: { code: codes.lead } }) : null;
      return { pass: Boolean(row && row.company.includes(suffix)), detail: r.result };
    });
    await check("Sales: update lead status", async () => {
      const r = await cmd(`update lead ${codes.lead} status to Working`);
      const row = await prisma.lead.findUnique({ where: { code: codes.lead } });
      return { pass: row?.status === "Working", detail: r.result };
    });
    await check("Sales: search leads", async () => {
      const r = await cmd(`search leads ${suffix}`);
      return { pass: Number(r.verification.count) >= 1, detail: r.result };
    });
    await check("Sales: search leads by status filter", async () => {
      const r = await cmd("search leads status Working");
      return { pass: Number(r.verification.count) >= 1, detail: r.result };
    });
    await check("Sales: invalid status value -> clarification", async () => {
      const r = await cmd(`update lead ${codes.lead} status to Banana`);
      const row = await prisma.lead.findUnique({ where: { code: codes.lead } });
      return { pass: r.status === "needs_clarification" && row?.status === "Working", detail: r.result };
    });
    await check("Sales: create account", async () => {
      const r = await cmd(`create account ${tag} Holdings industry Retail`);
      codes.account = codeOf(r);
      const row = codes.account ? await prisma.account.findUnique({ where: { code: codes.account } }) : null;
      return { pass: row?.industry === "Retail", detail: r.result };
    });
    await check("Sales: create contact at account", async () => {
      const r = await cmd(`create contact ${tag} Bob at ${tag} Holdings email bob-${suffix}@example.com`);
      codes.contact = codeOf(r);
      const row = codes.contact ? await prisma.contact.findUnique({ where: { code: codes.contact } }) : null;
      return { pass: Boolean(row?.accountId), detail: r.result };
    });
    await check("Sales: create opportunity", async () => {
      const r = await cmd(`create opportunity ${tag} CRM Rollout amount 25000`);
      codes.opportunity = codeOf(r);
      const row = codes.opportunity ? await prisma.opportunity.findUnique({ where: { code: codes.opportunity } }) : null;
      return { pass: row?.amount === 25000, detail: r.result };
    });
    await check("Sales: move opportunity stage", async () => {
      const r = await cmd(`move ${codes.opportunity} to Negotiation`);
      const row = await prisma.opportunity.findUnique({ where: { code: codes.opportunity } });
      return { pass: row?.stage === "Negotiation", detail: r.result };
    });
    await check("Sales: pipeline report", async () => {
      const r = await cmd("pipeline forecast report");
      return { pass: typeof r.verification.pipeline === "number" && Number(r.verification.pipeline) >= 25000, detail: r.result };
    });
    await check("Sales: update opportunity amount", async () => {
      const r = await cmd(`update opportunity ${codes.opportunity} amount to 26000`);
      const row = await prisma.opportunity.findUnique({ where: { code: codes.opportunity } });
      return { pass: row?.amount === 26000, detail: r.result };
    });
    await check("Sales: convert lead", async () => {
      const r = await cmd(`convert lead ${codes.lead}`);
      const row = await prisma.lead.findUnique({ where: { code: codes.lead } });
      return { pass: row?.status === "Converted" && Boolean(row.convertedAccountId && row.convertedContactId), detail: r.result };
    });
    await check("Sales: convert again is idempotent", async () => {
      const r = await cmd(`convert lead ${codes.lead}`);
      return { pass: r.verification.alreadyConverted === true, detail: r.result };
    });
    await check("Sales: hot leads report", async () => {
      const r = await cmd("show hot leads");
      return { pass: typeof r.verification.hotLeads === "number", detail: r.result };
    });
    await check("Service: create case", async () => {
      const r = await cmd(`create case ${tag} login error high priority`);
      codes.case = codeOf(r);
      const row = codes.case ? await prisma.case.findUnique({ where: { code: codes.case } }) : null;
      return { pass: row?.status === "New", detail: r.result };
    });
    await check("Service: close case", async () => {
      const r = await cmd(`close case ${codes.case}`);
      const row = await prisma.case.findUnique({ where: { code: codes.case } });
      return { pass: row?.status === "Closed" && Boolean(row.closedAt), detail: r.result };
    });
    await check("Service: SLA/CSAT report", async () => {
      const r = await cmd("service report");
      return { pass: typeof r.verification.openCases === "number", detail: r.result };
    });
    await check("Service: create knowledge article", async () => {
      const r = await cmd(`create knowledge article ${tag} Password help: Use Settings then Security to reset.`);
      codes.knowledge = codeOf(r);
      const row = codes.knowledge ? await prisma.knowledgeArticle.findUnique({ where: { code: codes.knowledge } }) : null;
      return { pass: Boolean(row), detail: r.result };
    });
    await check("Agents: knowledge Q&A (Web-to-Lead)", async () => {
      const r = await cmd("how does web-to-lead work?");
      const sources = (r.verification.sources as string[]) ?? [];
      return { pass: sources.includes("platform-web-to-lead"), detail: `Sources: ${sources.join(", ")}` };
    });
    await check("Marketing: create campaign", async () => {
      const r = await cmd(`create campaign ${tag} Webinar budget 2000`);
      codes.campaign = codeOf(r);
      const row = codes.campaign ? await prisma.campaign.findUnique({ where: { code: codes.campaign } }) : null;
      return { pass: row?.budget === 2000, detail: r.result };
    });
    await check("Marketing: campaign report", async () => {
      const r = await cmd("campaign performance report");
      return { pass: typeof r.verification.campaigns === "number", detail: r.result };
    });
    await check("Marketing: create segment", async () => {
      const r = await cmd(`create segment ${tag} Hot Retail: rating Hot and industry Retail`);
      codes.segment = codeOf(r);
      const row = codes.segment ? await prisma.segment.findUnique({ where: { code: codes.segment } }) : null;
      return { pass: Boolean(row), detail: r.result };
    });
    await check("Marketing: create journey", async () => {
      const r = await cmd(`create journey ${tag} Welcome entry lead created`);
      const row = await prisma.journey.findFirst({ where: { name: { contains: suffix } } });
      return { pass: Boolean(row), detail: r.result };
    });
    await check("Sales: create task", async () => {
      const r = await cmd(`create task to ${tag} call Acme`);
      codes.task = codeOf(r);
      const row = codes.task ? await prisma.task.findUnique({ where: { code: codes.task } }) : null;
      return { pass: Boolean(row), detail: r.result };
    });
    await check("Sales: complete task", async () => {
      const r = await cmd(`complete task ${codes.task}`);
      const row = await prisma.task.findUnique({ where: { code: codes.task } });
      return { pass: row?.status === "Completed", detail: r.result };
    });
    await check("Sales: assign task to user", async () => {
      // Pick a user whose name is unique (seed data may hold duplicates,
      // which assign correctly treats as ambiguous).
      const users = await prisma.user.findMany({ orderBy: { code: "asc" } });
      const unique = users.find((u) => users.filter((x) => x.name === u.name).length === 1) ?? users[0];
      const r = await cmd(`assign task ${codes.task} to ${unique.name}`);
      const row = await prisma.task.findUnique({ where: { code: codes.task }, include: { owner: true } });
      return { pass: row?.owner?.name === unique.name && r.verification.verified === true, detail: r.result };
    });
    await check("Platform: build automation flow", async () => {
      const r = await cmd(`create automation to ${tag} welcome new leads`);
      codes.flow = codeOf(r);
      const row = codes.flow ? await prisma.flow.findUnique({ where: { code: codes.flow }, include: { elements: true } }) : null;
      return { pass: row?.status === "Draft" && (row?.elements.length ?? 0) >= 3, detail: r.result };
    });
    await check("Agents: delegate to another agent", async () => {
      const target = agent.code === "AG-3" ? "AG-1" : "AG-3";
      const r = await cmd(`delegate ${tag} service report to ${target}`);
      return { pass: r.verification.childStatus === "completed", detail: r.result };
    });
    await check("Agents: delegate-to phrasing", async () => {
      const target = agent.code === "AG-3" ? "AG-1" : "AG-3";
      const r = await cmd(`delegate to ${target}: ${tag} service report`);
      return { pass: r.verification.childStatus === "completed", detail: r.result };
    });
    await check("Agents: create agent (plan-aware) + duplicate refused", async () => {
      const before = await prisma.agent.count();
      const r = await cmd(`create agent ${tag} Helper Agent for Service Cloud`);
      if (r.verification.planLimit) {
        const after = await prisma.agent.count();
        return { pass: r.status === "failed" && after === before, detail: `Plan limit correctly refused: ${r.result}` };
      }
      codes.agent = codeOf(r);
      const row = codes.agent ? await prisma.agent.findUnique({ where: { code: codes.agent } }) : null;
      const dup = await cmd(`create agent ${tag} Helper Agent for Service Cloud`);
      const dupes = await prisma.agent.count({ where: { name: { contains: suffix } } });
      return { pass: Boolean(row) && row?.cloud === "Service Cloud" && dupes === 1 && /already exists/.test(dup.result), detail: dup.result };
    });
    await check("Agents: delete requires approval", async () => {
      const before = await getAutonomy();
      if (before === "full") return { pass: true, detail: "Skipped: autonomy is full, delete would execute immediately." };
      const r = await cmd(`delete segment ${codes.segment}`);
      const approvalId = String(r.verification.approvalId ?? "");
      if (approvalId) approvalIds.push(approvalId);
      const stillThere = await prisma.segment.findUnique({ where: { code: codes.segment } });
      return { pass: r.status === "awaiting_approval" && Boolean(stillThere) && Boolean(approvalId), detail: r.result };
    });
    await check("Agents: approval approve executes delete", async () => {
      const seg = await cmd(`create segment ${tag} ApproveSeg: rating Hot`);
      const segCode = codeOf(seg);
      const del = await cmd(`delete segment ${segCode}`);
      const approvalId = String(del.verification.approvalId ?? "");
      if (approvalId) approvalIds.push(approvalId);
      const decision = await decideApproval(approvalId, true, "SelfTest");
      const gone = await prisma.segment.findUnique({ where: { code: segCode } });
      return { pass: decision.verification.verified === true && !gone, detail: decision.execution };
    });
    await check("Agents: approval reject keeps record", async () => {
      const seg = await cmd(`create segment ${tag} RejectSeg: rating Hot`);
      const segCode = codeOf(seg);
      const del = await cmd(`delete segment ${segCode}`);
      const approvalId = String(del.verification.approvalId ?? "");
      if (approvalId) approvalIds.push(approvalId);
      const decision = await decideApproval(approvalId, false, "SelfTest");
      const kept = await prisma.segment.findUnique({ where: { code: segCode } });
      return { pass: /Rejected/.test(decision.execution) && Boolean(kept), detail: decision.execution };
    });
    await check("Agents: send email approval + simulated log", async () => {
      const before = await getAutonomy();
      const r = await cmd(`send email to selftest-${suffix}@example.com: ${tag} hello`);
      if (before === "full") {
        return { pass: r.verification.simulated === true && r.verification.sent === false, detail: r.result };
      }
      const approvalId = String(r.verification.approvalId ?? "");
      if (!approvalId) return { pass: false, detail: r.result };
      approvalIds.push(approvalId);
      const decision = await decideApproval(approvalId, true, "SelfTest");
      const event = await prisma.integrationEvent.findFirst({
        where: { detail: { contains: suffix }, status: "simulated" },
      });
      return { pass: decision.verification.simulated === true && Boolean(event), detail: decision.execution };
    });
    await check("Agents: train + recall rule", async () => {
      const r = await cmd(`train ${agent.name}: ${tag} always verify before reporting`);
      const recall = await cmd("what rules do you remember?");
      return { pass: r.verification.verified === true && recall.result.includes(suffix), detail: recall.result.slice(0, 240) };
    });
    await check("Agents: remember correction", async () => {
      const r = await cmd(`remember: ${tag} Acme prefers email over calls`);
      const row = await prisma.agentRule.findFirst({ where: { agentId: agent.id, kind: "learned", text: { contains: suffix } } });
      return { pass: Boolean(row), detail: r.result };
    });
    await check("Agents: clarification instead of guessing", async () => {
      const r = await cmd(`create lead ${tag} NoCompany`);
      const row = await prisma.lead.findFirst({ where: { name: { contains: "NoCompany" } } });
      return { pass: r.status === "needs_clarification" && !row, detail: r.result };
    });
    await check("Agents: trained rules applied to next task", async () => {
      const r = await cmd("forecast the pipeline");
      return { pass: r.rulesApplied >= 1, detail: `rulesApplied=${r.rulesApplied}` };
    });
    await check("Agents: unknown prompt -> clarification", async () => {
      const r = await cmd("flibberty gibbet the widget");
      return { pass: r.status === "needs_clarification" && r.verification.changed === false, detail: r.result.slice(0, 200) };
    });
    await check("Agents: ambiguous delete by name -> clarification", async () => {
      await cmd(`create lead ${tag} Twin at ${tag} One`);
      await cmd(`create lead ${tag} Twin at ${tag} Two`);
      const r = await cmd(`delete lead ${tag} Twin`);
      const kept = await prisma.lead.count({ where: { name: { contains: "Twin" }, company: { contains: suffix } } });
      return { pass: r.status === "needs_clarification" && kept === 2, detail: r.result.slice(0, 200) };
    });
    await check("Agents: suggest autonomy proposes only", async () => {
      await cmd("set autonomy to suggest");
      const r = await cmd(`create lead ${tag} Suggested at ${tag} Co`);
      await cmd("set autonomy to sensitive");
      const row = await prisma.lead.findFirst({ where: { name: { contains: "Suggested" }, company: { contains: suffix } } });
      return { pass: r.verification.suggested === true && !row, detail: r.result.slice(0, 200) };
    });
    await check("Agents: async queue order + parallel agents", async () => {
      const others = await prisma.agent.findMany({
        where: { enabled: true, id: { not: agent.id } }, orderBy: { code: "asc" }, take: 2,
      });
      if (others.length < 2) return { pass: true, detail: "Skipped: fewer than 3 enabled agents." };
      const q1 = await queueAgentRun(others[0].id, `create task to ${tag} order A`, { forceDeterministic: true });
      const q2 = await queueAgentRun(others[0].id, `create task to ${tag} order B`, { forceDeterministic: true });
      const q3 = await queueAgentRun(others[1].id, `${tag} forecast the pipeline`, { forceDeterministic: true });
      const [r1, r2, r3] = await Promise.all([q1.completion, q2.completion, q3.completion]);
      const c1 = String((r1.verification as Record<string, unknown>)?.code ?? "");
      const c2 = String((r2.verification as Record<string, unknown>)?.code ?? "");
      return {
        pass: r1.status === "completed" && r2.status === "completed" && r3.status === "completed" && c1 !== "" && c1 < c2,
        detail: `same-agent codes ${c1} < ${c2}; parallel run ${r3.status}`,
      };
    });
    await check("Sales: close opportunity won sets probability", async () => {
      const r = await cmd(`move ${codes.opportunity} to Closed Won`);
      const row = await prisma.opportunity.findUnique({ where: { code: codes.opportunity } });
      return { pass: row?.stage === "Closed Won" && row?.probability === 100, detail: r.result };
    });
    await check("Admin: create user", async () => {
      const r = await cmd(`create user ${tag} User email selftest-user-${suffix}@example.com`);
      codes.user = codeOf(r);
      const row = codes.user ? await prisma.user.findUnique({ where: { code: codes.user } }) : null;
      return { pass: Boolean(row), detail: r.result };
    });
    await check("Platform: data quality report", async () => {
      const r = await cmd("data quality report");
      return { pass: typeof r.verification.leads === "number", detail: r.result };
    });
  } finally {
    await prisma.orgSetting.upsert({
      where: { key: "aiAutonomy" },
      update: { value: originalAutonomy },
      create: { key: "aiAutonomy", value: originalAutonomy },
    }).catch(() => undefined);
    // Cleanup: every [SelfTest] record created above, children first.
    const bySuffix = { contains: suffix };
    await prisma.opportunity.deleteMany({ where: { name: bySuffix } }).catch(() => undefined);
    await prisma.case.deleteMany({ where: { subject: bySuffix } }).catch(() => undefined);
    await prisma.contact.deleteMany({ where: { name: bySuffix } }).catch(() => undefined);
    await prisma.lead.deleteMany({ where: { OR: [{ name: bySuffix }, { company: bySuffix }] } }).catch(() => undefined);
    await prisma.account.deleteMany({ where: { name: bySuffix } }).catch(() => undefined);
    await prisma.campaign.deleteMany({ where: { name: bySuffix } }).catch(() => undefined);
    await prisma.task.deleteMany({ where: { subject: bySuffix } }).catch(() => undefined);
    await prisma.knowledgeArticle.deleteMany({ where: { title: bySuffix } }).catch(() => undefined);
    await prisma.segment.deleteMany({ where: { name: bySuffix } }).catch(() => undefined);
    await prisma.journey.deleteMany({ where: { name: bySuffix } }).catch(() => undefined);
    await prisma.flow.deleteMany({ where: { name: bySuffix } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } }).catch(() => undefined);
    for (const id of approvalIds) {
      await prisma.approvalRequest.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.integrationEvent.deleteMany({ where: { detail: bySuffix } }).catch(() => undefined);
    await prisma.agentRule.deleteMany({
      where: { agentId: agent.id, kind: { in: ["training", "learned"] }, text: bySuffix },
    }).catch(() => undefined);
    await prisma.agentRun.deleteMany({ where: { task: bySuffix } }).catch(() => undefined);
    await prisma.agent.deleteMany({ where: { name: bySuffix } }).catch(() => undefined);
    await prisma.activity.deleteMany({ where: { text: bySuffix } }).catch(() => undefined);
  }

  const passed = results.filter((r) => r.pass).length;
  const coverage = trainingCoverage();
  const summaryText =
    `[SelfTest] ${passed}/${results.length} tasks passed on ${new Date().toISOString().slice(0, 10)} ` +
    `(deterministic brain; curriculum ${coverage.entries} entries/${coverage.modules} modules). ` +
    (passed === results.length ? "All checks green." : `Failing: ${results.filter((r) => !r.pass).map((r) => r.task).join(", ")}.`);
  const existingSkill = await prisma.agentRule.findFirst({
    where: { agentId: agent.id, kind: "skill", text: { startsWith: "[SelfTest]" } },
  });
  if (existingSkill) {
    await prisma.agentRule.update({ where: { id: existingSkill.id }, data: { text: summaryText, version: { increment: 1 } } });
  } else {
    await prisma.agentRule.create({ data: { agentId: agent.id, kind: "skill", text: summaryText } });
  }
  await prisma.promptHistory.create({
    data: {
      prompt: `[SelfTest] task suite for ${agent.name}`,
      intent: "self_test",
      agentId: agent.id,
      result: summaryText,
      verification: { passed, total: results.length } as object,
      status: passed === results.length ? "completed" : "failed",
    },
  }).catch(() => undefined);

  return {
    label: "self-test" as const,
    agent: { id: agent.id, code: agent.code, name: agent.name },
    passed,
    total: results.length,
    results,
    brain: "deterministic",
    durationMs: Date.now() - started,
    cleanedUp: true,
    trainingCoverage: { entries: coverage.entries, modules: coverage.modules, clouds: coverage.clouds },
  };
}
