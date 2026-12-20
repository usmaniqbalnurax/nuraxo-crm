/**
 * A-to-Z training knowledge for Nuraxo CRM agents.
 *
 * This is the agents' curriculum: structured entries covering every cloud,
 * object, automation surface, admin area, integration (with honest status)
 * and task recipe in this CRM. It is used two ways:
 *   1. Retrieval grounding for the pretrained LLM brain (lib/llm.ts) — the
 *      top matching entries are injected into the prompt so the model plans
 *      against how THIS CRM actually works.
 *   2. Deterministic knowledge Q&A when no LLM key is available.
 *
 * Retrieval is TF-IDF-style keyword scoring over title/keywords/body —
 * no embeddings, no external service, fully measurable.
 */

export type KnowledgeEntry = {
  id: string;
  module: string;
  cloud: "Sales" | "Service" | "Marketing" | "Platform" | "Agents";
  title: string;
  body: string;
  keywords: string[];
  examples: string[];
};

const E = (
  id: string,
  module: string,
  cloud: KnowledgeEntry["cloud"],
  title: string,
  body: string,
  keywords: string[],
  examples: string[] = [],
): KnowledgeEntry => ({ id, module, cloud, title, body, keywords, examples });

export const KNOWLEDGE: KnowledgeEntry[] = [
  // ---------- Sales Cloud ----------
  E("sales-leads", "Sales: Leads", "Sales", "Leads (LD-####)",
    "A lead is an unqualified prospect: name, company, title, email, phone, status (New, Working, Nurturing, Qualified, Converted, Unqualified), rating (Hot/Warm/Cold), score 0-100, source, industry, employees, country and owner. Create with 'create lead <name> at <company>'; update fields by code, e.g. 'update lead LD-1011 status to Qualified'. Never invent an email or phone the user did not give.",
    ["lead", "prospect", "qualify", "rating", "score", "source"],
    ["create lead Sara Khan at Acme Traders", "update lead LD-1011 status to Qualified"]),
  E("sales-lead-scoring", "Sales: Leads", "Sales", "Lead scoring & routing",
    "Hot leads (rating Hot, not Converted) are the same-day call list, ordered by score. The qualification workflow creates one open call task per hot lead that does not already have one, then verifies the open-task count in the database. Unassigned leads (ownerName Unassigned) should be routed to an owner before nurturing.",
    ["hot lead", "scoring", "routing", "qualify", "call list", "unassigned"],
    ["qualify hot leads", "show hot leads"]),
  E("sales-lead-conversion", "Sales: Leads", "Sales", "Lead conversion",
    "Converting a lead finds or creates the Account from the lead's company, creates a Contact from the lead person, links both back to the lead (convertedAccountId/convertedContactId) and sets lead status to Converted. Conversion is verified by reading back the lead status and the new account/contact codes. A converted lead is never converted twice.",
    ["convert", "conversion", "account", "contact"],
    ["convert lead LD-1011"]),
  E("sales-accounts", "Sales: Accounts", "Sales", "Accounts (AC-####)",
    "An account is a company: name, industry, type (Prospect/Customer/Partner), revenue, employees, city, phone, health (Healthy/At Risk/Critical) and owner. Accounts hold contacts, opportunities and cases. Create with 'create account <name>' and optionally industry/city/employees.",
    ["account", "company", "customer", "health", "industry"],
    ["create account Acme Traders industry Retail"]),
  E("sales-contacts", "Sales: Contacts", "Sales", "Contacts (CT-####)",
    "A contact is a person at an account: name, title, email, phone, account and owner. Create with 'create contact <name> at <account name or AC-code>' plus optional email/title. Contacts link to cases and opportunities.",
    ["contact", "person", "email", "phone"],
    ["create contact Sara Khan at Acme Traders email sara@example.com"]),
  E("sales-opportunities", "Sales: Opportunities", "Sales", "Opportunities (OP-####) & stages",
    "An opportunity is a deal: name, amount, stage (Discovery, Qualification, Proposal, Negotiation, Closed Won, Closed Lost), probability %, close date, type, account, contact and owner. Move with 'move OP-4011 to Negotiation'; closing sets probability 100 (Won) or 0 (Lost). Amounts are in USD.",
    ["opportunity", "deal", "stage", "pipeline", "amount", "close date", "probability"],
    ["create opportunity Acme CRM Rollout amount 25000", "move OP-4011 to Negotiation"]),
  E("sales-forecast", "Sales: Opportunities", "Sales", "Pipeline & forecast reporting",
    "Open pipeline is the sum of amounts for opportunities not Closed Won/Lost; weighted forecast multiplies each amount by its probability. Reports must be computed from live database rows and state the counts behind the totals, never estimated.",
    ["forecast", "pipeline", "revenue", "weighted", "report"],
    ["pipeline forecast", "how much revenue is closed won"]),
  E("sales-tasks-activities", "Sales: Activities", "Sales", "Tasks (TK-####) & activities",
    "Tasks are follow-ups: subject, status (Not Started, In Progress, Completed), priority, due date, related record and owner. Activities are the audit-style feed of what humans and agents did. Create with 'create task to <subject>'; complete with 'complete task TK-7009'.",
    ["task", "follow-up", "activity", "due date", "reminder"],
    ["create task to call Acme tomorrow", "complete task TK-7009"]),

  // ---------- Service Cloud ----------
  E("service-cases", "Service: Cases", "Service", "Cases (CS-####)",
    "A case is a support ticket: subject, status (New, Working, Escalated, Closed), priority (Low/Medium/High/Critical), origin, SLA hours, CSAT, account, contact and owner. Create with 'create case <subject>'; close with 'close case CS-5010' which stamps closedAt.",
    ["case", "ticket", "support", "priority", "close case"],
    ["create case Login page error for Acme", "close case CS-5010"]),
  E("service-sla-triage", "Service: Cases", "Service", "Case triage & SLA",
    "Triage takes New cases with Critical/High priority, moves them to Working and creates an SLA watch task per case, then verifies how many urgent cases remain New. Critical cases carry the shortest SLA; escalate rather than letting an SLA breach silently.",
    ["triage", "sla", "escalate", "urgent", "breach"],
    ["triage urgent cases", "case sla report"]),
  E("service-knowledge", "Service: Knowledge", "Service", "Knowledge articles (KB-####)",
    "Knowledge articles answer repeat questions: title, category, body, views and helpful votes. Create with 'create knowledge article <title>: <body>'. Agents should search knowledge before drafting a support reply and cite the article code.",
    ["knowledge", "article", "kb", "help center", "faq"],
    ["create knowledge article Password reset: Use Settings > Security"]),
  E("service-web-to-case", "Service: Web-to-Case", "Service", "Web-to-Case",
    "POST /api/web-to-case accepts public website form submissions and creates a real Case plus a WebSubmission record, so website support requests land in the same queue as agent-created cases. It is a public endpoint: validate input, never trust payload fields blindly.",
    ["web-to-case", "website form", "public endpoint", "submission"],
    ["how does web-to-case work"]),
  E("service-csat", "Service: Cases", "Service", "CSAT & case quality",
    "Closed cases can carry a CSAT score (1-5). Service reporting covers open cases by priority/status, SLA risk and average CSAT of closed cases, all computed from live rows.",
    ["csat", "satisfaction", "quality", "survey"],
    ["service report", "average csat"]),

  // ---------- Marketing Cloud ----------
  E("marketing-campaigns", "Marketing: Campaigns", "Marketing", "Campaigns (CM-####)",
    "A campaign is a marketing send/program: name, type (Email/WhatsApp/Social/Event), status (Draft/Active/Completed), budget, sent, opens, clicks, leads generated and attributed revenue. Create with 'create campaign <name>' optionally with budget/type.",
    ["campaign", "email campaign", "budget", "opens", "clicks"],
    ["create campaign Q3 Webinar budget 2000"]),
  E("marketing-segments", "Marketing: Segments", "Marketing", "Segments (SG-#)",
    "A segment is an audience definition: name, criteria text and member count, e.g. 'Hot leads in Retail'. Create with 'create segment <name>: <criteria>'. Segments feed campaigns and journeys; member counts must come from data, not guesses.",
    ["segment", "audience", "criteria", "targeting"],
    ["create segment Hot Retail Leads: rating Hot and industry Retail"]),
  E("marketing-journeys", "Marketing: Journeys", "Marketing", "Journeys",
    "A journey is a multi-step nurture path: name, status (Draft/Active), entry criteria and ordered steps (email, wait, task, condition). Create with 'create journey <name> entry <criteria>'. Journey sends follow the same honest integration rules as campaigns.",
    ["journey", "nurture", "drip", "automation path"],
    ["create journey New Lead Welcome entry lead created"]),
  E("marketing-templates", "Marketing: Templates", "Marketing", "Email & WhatsApp templates (TP-#)",
    "Templates hold reusable subject/body per channel (Email or WhatsApp). Flows and sends reference templates by code. Personalize with real record fields; never send an identical blast pretending it is personal.",
    ["template", "email template", "whatsapp template"],
    ["list templates"]),
  E("marketing-reporting", "Marketing: Reporting", "Marketing", "Campaign performance reporting",
    "Campaign reporting sums sent/opens/clicks/leads/revenue across campaigns and names the best performer by attributed revenue. Click rate = clicks/sent. All numbers from live rows with counts stated.",
    ["campaign performance", "roi", "attribution", "click rate"],
    ["campaign performance report"]),

  // ---------- Platform: automation ----------
  E("platform-flows", "Platform: Flows", "Platform", "Flows & automation (FL-#)",
    "A flow is a record-triggered or scheduled automation: name, type, status (Draft/Active), object, trigger and ordered elements (Start, Send Email, Create Task, Update Record, Condition, End). 'create automation to <goal>' builds a Draft flow with elements; a human activates it in Flow Builder. Draft is the safe default — agents do not silently activate automations.",
    ["flow", "automation", "trigger", "workflow", "record-triggered"],
    ["create automation to welcome new leads"]),
  E("platform-web-to-lead", "Platform: Web-to-Lead", "Platform", "Web-to-Lead",
    "POST /api/web-to-lead accepts public website form submissions and creates a real Lead (source Web) plus a WebSubmission record. New web leads then flow through scoring/routing like any other lead.",
    ["web-to-lead", "website form", "lead capture", "public endpoint"],
    ["how does web-to-lead work"]),
  E("platform-validation", "Platform: Data quality", "Platform", "Validation rules & data quality",
    "Validation rules (VR-#) guard object fields with a formula and error message. Data-quality reporting counts leads missing email, unassigned leads and contacts missing phone, and recommends the highest-impact fix first.",
    ["validation", "data quality", "duplicate", "missing email", "audit"],
    ["data quality report"]),
  E("platform-approvals", "Platform: Approvals", "Platform", "Approval processes & requests",
    "Sensitive actions (delete, external send, some updates) create an ApprovalRequest with the stored action payload instead of executing immediately, unless autonomy is Full. Approving executes the stored action and verifies the result; rejecting executes nothing. The run that asked sits in awaiting_approval until decided.",
    ["approval", "approve", "reject", "sensitive", "inbox"],
    ["delete lead LD-1011", "send email to Sara about the proposal"]),
  E("platform-search", "Platform: Search & reports", "Platform", "Search & reporting",
    "Search matches name/company/email/code per object with 'search leads <term>' or 'find account <term>'; list with status filters like 'list leads status Hot'. Reports (counts, pipeline, cases, campaigns, data quality) are computed live and include the underlying counts.",
    ["search", "find", "list", "report", "counts", "summary"],
    ["search leads Acme", "org summary report"]),

  // ---------- Platform: admin / setup ----------
  E("admin-users", "Admin: Users", "Platform", "Users (US-#)",
    "Users are org members: name, username, email, title, department, profile, role, manager, plan and active/frozen state. Create with 'create user <name> email <email>'. Passwords are never set or shared through agent prompts; the user sets their own through the secure sign-up flow.",
    ["user", "create user", "login", "member"],
    ["create user Ali Raza email ali@example.com"]),
  E("admin-profiles-roles", "Admin: Security", "Platform", "Profiles, roles & permission sets",
    "Profiles (PF-#) grant object permissions (create/read/update/delete/view-all/modify-all) and agent rights; roles (RL-#) form the reporting hierarchy; permission sets (PS-#) add grants on top of a profile. Least privilege: grant the minimum that lets the job be done.",
    ["profile", "role", "permission set", "object permission", "security"],
    ["list profiles", "explain roles and profiles"]),
  E("admin-groups-queues", "Admin: Security", "Platform", "Groups & queues",
    "Public groups share records with a set of users; queues own unassigned work (e.g. a support queue owning New cases) until a member picks it up. Group membership is explicit rows, not free text.",
    ["group", "queue", "sharing", "assignment"],
    ["list groups"]),
  E("admin-setup", "Admin: Setup", "Platform", "Setup items",
    "Setup holds org configuration: public groups, queues, workflow/escalation/auto-response rules, duplicate rules, holidays, record types, page layouts, triggers and Lightning pages. Agents read setup before changing behavior and audit every admin change.",
    ["setup", "configuration", "record type", "layout", "duplicate rule"],
    ["show setup"]),
  E("admin-custom-objects", "Admin: Customization", "Platform", "Custom objects & fields",
    "Custom objects (apiName, label) with custom fields (key, label, type, required) extend the CRM without code; custom records store JSON data per object. Prefer standard objects first; customize only for a real business entity.",
    ["custom object", "custom field", "schema", "extend"],
    ["list custom objects"]),
  E("admin-sharing-audit", "Admin: Security", "Platform", "Sharing, audit & login history",
    "Sharing settings control org-wide default access per object. Every mutation writes an AuditLog row (actor, action, entity) and agent work writes Activities; login history records sign-ins. If it is not in the audit log, it did not happen.",
    ["sharing", "audit log", "login history", "compliance"],
    ["show audit log"]),

  // ---------- Integrations (honest status) ----------
  E("integrations-overview", "Integrations", "Platform", "Integrations: honest status",
    "Integration rows (email, WhatsApp, Make.com, etc.) carry connected state and an event log. Until real provider credentials are connected by the account owner, sends are logged as 'simulated' — agents must say simulated, never claim a message was delivered. Connecting a provider is the owner's step; agents never ask for passwords or API keys in chat.",
    ["integration", "connect", "simulated", "make.com", "provider"],
    ["are integrations connected", "send whatsapp to Sara: hello"]),
  E("integrations-send", "Integrations", "Platform", "Sending email / WhatsApp",
    "An external send is a sensitive action: it creates an approval request first (unless autonomy is Full). On approval the send is recorded as an IntegrationEvent with status simulated until a real provider is connected. Recipient and message must both be explicit; otherwise ask a clarification question.",
    ["send email", "send whatsapp", "message", "outreach"],
    ["send email to sara@example.com: Your proposal is ready"]),

  // ---------- Agents ----------
  E("agents-roster", "Agents: Roster", "Agents", "Agent roster & clouds",
    "Seeded agents: AG-1 Nuraxo Sales Agent (Sales), AG-2 Lead Qualification Agent (Sales), AG-3 Case Resolution Agent (Service), AG-4 Service Agent (Service), AG-5 Campaign Agent (Marketing), AG-6 Marketing Agent (Marketing). Each agent has instructions, tools, rules, autonomy, status (idle/working) and tasksDone. Create more with 'create agent <name> for <cloud>'.",
    ["agent", "roster", "sales agent", "service agent", "campaign agent"],
    ["list agents", "create agent Renewals Agent for Sales Cloud"]),
  E("agents-async-runs", "Agents: Execution", "Agents", "Async runs, queues & step logs",
    "Every agent task is an AgentRun with its own session: status queued -> running -> completed/failed/awaiting_approval, and a live step log (understand task, plan, execute on DB, verify read-back, report). Runs for the same agent queue in submission order; different agents run truly in parallel. Poll GET /api/agents/runs for live steps; polling also recovers runs stranded by a restart (queued runs resume, stale running runs are marked interrupted).",
    ["run", "queue", "parallel", "step log", "session", "async"],
    ["run agents in parallel"]),
  E("agents-delegation", "Agents: Execution", "Agents", "Delegation between agents",
    "'delegate <task> to <agent>' creates a child run (parentRunId set) on the target agent, respecting that agent's queue. Delegate by specialty: qualification to AG-2, case triage to AG-3, campaign analysis to AG-5. The parent reports the child's verified output. Delegating back into the same chain (A to B to A) is refused as a cycle instead of deadlocking both queues. To give a record to a person instead, use 'assign task TK-#### to <user name>'.",
    ["delegate", "child run", "handoff", "assign"],
    ["delegate triage urgent cases to Case Resolution Agent"]),
  E("agents-autonomy", "Agents: Safety", "Agents", "Autonomy modes & sensitive actions",
    "Org autonomy: suggest (propose only), sensitive (act, but delete/external-send need approval — the default), full (act without approval). Set with 'set autonomy to sensitive'. Even in full mode every mutation is verified by read-back and audited.",
    ["autonomy", "full autonomy", "sensitive", "suggest only", "permission"],
    ["set autonomy to sensitive"]),
  E("agents-training", "Agents: Learning", "Agents", "Training an agent (rules)",
    "'train <agent>: <rule>' stores an AgentRule kind=training; 'remember: <fact>' and corrections ('correction: ...') store kind=learned. Rules are loaded into that agent's context on every future task, alongside retrieved knowledge. Ask 'what rules do you remember' to recall them. This is retrieval + feedback learning on a pretrained model, not fine-tuning.",
    ["train", "teach", "remember", "learned rule", "correction", "feedback"],
    ["train Nuraxo Sales Agent: always create a follow-up task for Hot leads", "remember: Acme prefers email over calls"]),
  E("agents-brain", "Agents: Brain", "Agents", "Agent brain: pretrained LLM + deterministic executor",
    "When a Gemini key is available (server env GEMINI_API_KEY or the user's browser key sent as x-gemini-key), the pretrained gemini-2.5-flash model parses the natural-language task into a structured intent/plan grounded in retrieved knowledge and the agent's rules. A deterministic layer then executes that plan on PostgreSQL and verifies by read-back — the model never writes to the database directly. Without a key — or if the key is invalid or the model times out — a deterministic parser does the same job and the result is labelled with its brain plus the fallback reason.",
    ["gemini", "llm", "brain", "pretrained", "model", "deterministic"],
    ["which brain are you using"]),
  E("agents-self-test", "Agents: Evaluation", "Agents", "Self-test harness",
    "POST /api/agents/self-test runs a 45-task suite (create/update/search/forecast/convert/move/assign/delegate/approval approve+reject/train/clarification/queue-order across all clouds) against the live database with [SelfTest]-prefixed records, verifies each result, cleans up after itself and returns measured pass/total. Claims about agent ability come from this suite, not adjectives.",
    ["self-test", "evaluation", "test suite", "benchmark", "verify"],
    ["run self-test"]),
  E("agents-clarification", "Agents: Safety", "Agents", "Clarification over guessing",
    "When a task is missing required detail (lead without company, send without recipient/message, delete without target, update without field/value), matches several records by name, uses an invalid status/stage value, or cannot be mapped to a CRM action at all, the agent asks one specific clarification question and changes nothing. Guessing contact details or record identity is forbidden.",
    ["clarify", "missing detail", "question", "ambiguous"],
    ["create lead Sara"]),

  // ---------- Task recipes ----------
  E("recipe-morning-sales", "Recipes", "Sales", "Recipe: morning sales sweep",
    "1) 'qualify hot leads' to create call tasks. 2) 'pipeline forecast' for the numbers. 3) 'data quality report' and route unassigned leads. Run AG-2 and AG-1 in parallel for speed.",
    ["recipe", "morning", "sales sweep", "routine"],
    ["qualify hot leads"]),
  E("recipe-new-lead", "Recipes", "Sales", "Recipe: work a new lead end-to-end",
    "'create lead <name> at <company> email <email>', then 'update lead LD-#### status to Working', 'create task to call <name>', and when qualified 'convert lead LD-####' followed by 'create opportunity <deal> amount <n>'.",
    ["recipe", "new lead", "end to end"],
    ["create lead Sara Khan at Acme Traders email sara@example.com"]),
  E("recipe-service-day", "Recipes", "Service", "Recipe: service day start",
    "1) 'triage urgent cases'. 2) 'service report' for open/SLA/CSAT. 3) Delegate deep dives: 'delegate review escalated cases to Service Agent'.",
    ["recipe", "service", "triage"],
    ["triage urgent cases"]),
  E("recipe-campaign-launch", "Recipes", "Marketing", "Recipe: campaign launch prep",
    "1) 'create segment <name>: <criteria>'. 2) 'create campaign <name> budget <n>'. 3) 'create journey <name> entry <criteria>'. 4) External sends still need approval and stay simulated until a provider is connected.",
    ["recipe", "campaign launch", "marketing"],
    ["create campaign Q3 Webinar budget 2000"]),
  E("recipe-parallel", "Recipes", "Agents", "Recipe: parallel multi-agent run",
    "POST /api/agents/run-parallel with one item per agent (sales sweep + case triage + campaign report) runs all three sessions concurrently; each keeps its own step log. Same-agent items queue in order instead of colliding.",
    ["recipe", "parallel", "multi-agent"],
    ["run agents in parallel"]),
  E("recipe-safe-delete", "Recipes", "Agents", "Recipe: safe delete",
    "'delete lead LD-####' never deletes instantly in sensitive mode: it files an approval request and the run waits in awaiting_approval. Approve in the Approvals inbox to execute + verify, or reject to keep the record.",
    ["recipe", "delete", "approval", "safe"],
    ["delete lead LD-1011"]),
];

// ---------- TF-IDF-style retrieval ----------

const STOP = new Set(
  "a an the and or of to in for on with is are be do does how what when which who can i me my we you your it this that at by from as".split(" "),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

type Indexed = { entry: KnowledgeEntry; tf: Map<string, number> };

const INDEX: Indexed[] = KNOWLEDGE.map((entry) => {
  const tf = new Map<string, number>();
  const add = (text: string, weight: number) => {
    for (const tok of tokenize(text)) tf.set(tok, (tf.get(tok) ?? 0) + weight);
  };
  add(entry.title, 3);
  add(entry.keywords.join(" "), 3);
  add(entry.module, 2);
  add(entry.body, 1);
  add(entry.examples.join(" "), 1);
  return { entry, tf };
});

const IDF = new Map<string, number>();
for (const { tf } of INDEX) {
  for (const tok of tf.keys()) IDF.set(tok, (IDF.get(tok) ?? 0) + 1);
}
for (const [tok, df] of IDF) IDF.set(tok, Math.log(1 + INDEX.length / df));

export type RetrievedKnowledge = { entry: KnowledgeEntry; score: number };

/** Keyword/TF-IDF retrieval over the training curriculum. */
export function retrieveKnowledge(query: string, k = 4): RetrievedKnowledge[] {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length) return [];
  const scored = INDEX.map(({ entry, tf }) => {
    let score = 0;
    for (const term of terms) {
      const w = tf.get(term);
      if (w) score += (1 + Math.log(w)) * (IDF.get(term) ?? 0);
      // light stemming: prefix match for plurals/verb forms
      else if (term.length > 4) {
        for (const [tok, tw] of tf) {
          if (tok.startsWith(term.slice(0, -1)) || term.startsWith(tok)) {
            score += 0.4 * (IDF.get(tok) ?? 0) * (1 + Math.log(tw));
            break;
          }
        }
      }
    }
    return { entry, score: Math.round(score * 100) / 100 };
  })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

export function trainingCoverage() {
  const perModule: Record<string, number> = {};
  const perCloud: Record<string, number> = {};
  for (const e of KNOWLEDGE) {
    perModule[e.module] = (perModule[e.module] ?? 0) + 1;
    perCloud[e.cloud] = (perCloud[e.cloud] ?? 0) + 1;
  }
  return {
    entries: KNOWLEDGE.length,
    modules: Object.keys(perModule).length,
    clouds: perCloud,
    perModule,
    objects: [
      "leads", "accounts", "contacts", "opportunities", "cases", "campaigns",
      "tasks", "knowledge", "segments", "journeys", "flows", "agents",
      "users", "profiles", "roles", "permission-sets", "groups",
      "integrations", "templates", "approvals", "custom-objects",
    ],
    recipes: KNOWLEDGE.filter((e) => e.module === "Recipes").length,
    method: "pretrained LLM (when key available) + TF-IDF retrieval over this curriculum + per-agent training/learned rules; deterministic executor verifies every write. No fine-tuning.",
  };
}
