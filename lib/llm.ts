/**
 * Pretrained LLM brain for Nuraxo CRM agents (Google Gemini via REST).
 *
 * Role split (deliberate, for safety and measurability):
 *   - The pretrained model UNDERSTANDS: it parses a natural-language task
 *     into a structured intent/plan JSON, grounded in retrieved training
 *     knowledge (lib/knowledge.ts) and the agent's stored rules.
 *   - The deterministic layer (lib/agents.ts) EXECUTES that plan against
 *     PostgreSQL and verifies by read-back. The model never touches the DB.
 *
 * Key resolution: server env GEMINI_API_KEY first, else the per-request
 * `x-gemini-key` header (the user's browser-stored key). The key is used
 * transiently for one HTTPS call — never logged, never stored, never
 * returned. Model: env GEMINI_MODEL, default "gemini-2.5-flash".
 *
 * No key / any failure -> null, and the caller falls back to the
 * deterministic parser. Every result is labelled with its brain.
 */

import type { RetrievedKnowledge } from "./knowledge";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function brainLabel(usedLlm: boolean): string {
  return usedLlm ? `${geminiModel()} (pretrained)` : "deterministic";
}

/** Resolve a Gemini key without ever logging or persisting it. */
export function resolveGeminiKey(headerKey?: string | null): string | null {
  const env = process.env.GEMINI_API_KEY?.trim();
  if (env) return env;
  const header = headerKey?.trim();
  return header ? header : null;
}

/**
 * Candidate keys in priority order: server env first, then the per-request
 * browser key. The caller tries each until one parses, so an invalid env
 * key cannot mask a valid browser key (and vice versa). Keys are used
 * transiently only — never logged, stored or returned.
 */
export function resolveGeminiKeys(headerKey?: string | null): string[] {
  const keys = [process.env.GEMINI_API_KEY?.trim(), headerKey?.trim()]
    .filter((k): k is string => Boolean(k));
  return [...new Set(keys)];
}

export const INTENT_ACTIONS = [
  "create", "update", "convert_lead", "move_stage", "close_case",
  "complete_task", "search", "report", "train", "remember", "recall_rules",
  "delegate", "build_flow", "create_agent", "create_user", "delete", "assign",
  "send_message", "knowledge_qa", "set_autonomy", "clarify", "agent_work",
] as const;

export type IntentAction = (typeof INTENT_ACTIONS)[number];

/** Structured intent/plan produced by either brain (LLM or deterministic). */
export type IntentPlan = {
  action: IntentAction;
  /** CRM object: leads|accounts|contacts|opportunities|cases|campaigns|tasks|knowledge|segments|journeys|agents|users|flows */
  entity?: string;
  /** Record code when the task names one, e.g. LD-1011. */
  targetCode?: string;
  /** Record/agent/person name when named instead of a code. */
  targetName?: string;
  /** Field values for create/update, e.g. {name, company, status, amount}. */
  fields?: Record<string, string | number>;
  /** Filters for search/report, e.g. {status:"Hot", query:"Acme"}. */
  filters?: Record<string, string>;
  /** Free text payload: rule text, message body, delegate task, question… */
  text?: string;
  /** Report/agent-work topic: pipeline|cases|campaigns|data_quality|hot_leads|overview|triage */
  topic?: string;
  /** Human-readable one-line plan summary drafted by the brain. */
  summary?: string;
  /** Set when required detail is missing — ask, never guess. */
  clarification?: string;
};

const SYSTEM_PROMPT = `You are the planning brain of a Nuraxo CRM agent (Sales, Service & Marketing Clouds).
Parse the user's natural-language CRM task into ONE structured intent JSON.
You do NOT execute anything and you must NEVER invent record codes, emails,
phone numbers or amounts that the user did not provide.
If required detail is missing (lead without company, send without recipient
or message, delete/update without a target), use action "clarify" and put
one specific question in "clarification".

Actions: ${INTENT_ACTIONS.join(", ")}.
Entities: leads, accounts, contacts, opportunities, cases, campaigns, tasks,
knowledge, segments, journeys, agents, users, flows.
- create: entity + fields (leads need name+company; opportunities name+amount if given)
- update: entity + targetCode/targetName + fields with the new values
- convert_lead / close_case / complete_task: targetCode or targetName
- move_stage: opportunity targetCode/targetName + fields.stage
- search: entity + filters {query?, status?, rating?, stage?, priority?}
- report: topic one of pipeline|cases|campaigns|data_quality|hot_leads|overview
- agent_work: topic one of qualify|triage|forecast|campaigns|data_quality|overview
- train: targetName = agent name/code, text = rule. remember: text = fact to store.
- delegate: targetName = agent name/code, text = task for that agent
- assign: entity + targetCode/targetName + fields.owner = user name to assign to
- build_flow: text = automation goal. create_agent: fields {name, cloud}.
- create_user: fields {name, email}. delete: entity + targetCode/targetName.
- send_message: fields {channel: "email"|"whatsapp", recipient}, text = message
- knowledge_qa: text = the question. set_autonomy: fields {mode}.
Reply with ONLY a JSON object:
{"action":string,"entity"?:string,"targetCode"?:string,"targetName"?:string,
"fields"?:object,"filters"?:object,"text"?:string,"topic"?:string,
"summary":string,"clarification"?:string}
"summary" is a short human plan sentence, e.g. "Create lead Sara Khan at Acme, then verify it in the database."`;

function sanitize(raw: unknown): IntentPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const action = String(r.action ?? "") as IntentAction;
  if (!(INTENT_ACTIONS as readonly string[]).includes(action)) return null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const obj = (v: unknown) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    const out: Record<string, string | number> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === "string" && val.trim()) out[k] = val.trim();
      else if (typeof val === "number" && Number.isFinite(val)) out[k] = val;
    }
    return Object.keys(out).length ? out : undefined;
  };
  const fields = obj(r.fields);
  const filtersRaw = obj(r.filters);
  const filters = filtersRaw
    ? Object.fromEntries(Object.entries(filtersRaw).map(([k, v]) => [k, String(v)]))
    : undefined;
  return {
    action,
    entity: str(r.entity)?.toLowerCase(),
    targetCode: str(r.targetCode)?.toUpperCase(),
    targetName: str(r.targetName),
    fields,
    filters,
    text: str(r.text),
    topic: str(r.topic)?.toLowerCase(),
    summary: str(r.summary),
    clarification: str(r.clarification),
  };
}

/**
 * Ask the pretrained model to parse a task. Returns null on no key, HTTP
 * error, timeout or unparseable output — caller uses deterministic fallback.
 */
export async function parseTaskWithGemini(opts: {
  task: string;
  agentName: string;
  agentCloud: string;
  knowledge: RetrievedKnowledge[];
  rules: string[];
  apiKey: string | null;
}): Promise<IntentPlan | null> {
  if (!opts.apiKey) return null;
  const model = geminiModel();
  const grounding = opts.knowledge
    .map((k) => `- [${k.entry.module}] ${k.entry.title}: ${k.entry.body}`)
    .join("\n");
  const rules = opts.rules.length
    ? opts.rules.map((r) => `- ${r}`).join("\n")
    : "(none yet)";
  const prompt = `${SYSTEM_PROMPT}

Agent: ${opts.agentName} (${opts.agentCloud})
Relevant training knowledge:
${grounding || "(none retrieved)"}
This agent's stored training/learned rules:
${rules}

Task: ${opts.task}`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": opts.apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!res.ok) return null; // never surface key or provider error body
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
    if (!text) return null;
    return sanitize(JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
  } catch {
    return null;
  }
}
