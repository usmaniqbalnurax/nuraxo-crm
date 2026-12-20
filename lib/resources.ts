import { prisma } from "./prisma";

/**
 * Allow-listed generic CRUD over Prisma delegates.
 * Every CRM object the UI touches is listed here with its writable fields,
 * searchable fields and human-code prefix (LD-1001, AC-2001, ...).
 */
export type ResourceDef = {
  delegate: string;
  codePrefix?: string;
  codeStart?: number;
  fields: string[];
  search: string[];
  include?: Record<string, unknown>;
  orderBy?: Record<string, string>;
};

const R = (
  delegate: string,
  fields: string[],
  search: string[],
  extra: Partial<ResourceDef> = {},
): ResourceDef => ({ delegate, fields, search, ...extra });

export const RESOURCES: Record<string, ResourceDef> = {
  leads: R("lead",
    ["name","company","title","email","phone","status","rating","score","source","industry","employees","country","ownerId","ownerName"],
    ["name","company","email","code"], { codePrefix: "LD", codeStart: 1011, include: { owner: { select: { id: true, name: true } } } }),
  accounts: R("account",
    ["name","industry","type","revenue","employees","city","phone","health","ownerId"],
    ["name","industry","code"], { codePrefix: "AC", codeStart: 2009, include: { owner: { select: { id: true, name: true } }, _count: { select: { contacts: true, opportunities: true, cases: true } } } }),
  contacts: R("contact",
    ["name","title","email","phone","accountId","ownerId"],
    ["name","email","code"], { codePrefix: "CT", codeStart: 3011, include: { account: { select: { id: true, name: true } }, owner: { select: { id: true, name: true } } } }),
  opportunities: R("opportunity",
    ["name","amount","stage","probability","closeDate","type","accountId","contactId","ownerId"],
    ["name","code"], { codePrefix: "OP", codeStart: 4011, include: { account: { select: { id: true, name: true } }, owner: { select: { id: true, name: true } } } }),
  cases: R("case",
    ["subject","status","priority","origin","slaHours","csat","accountId","contactId","ownerId"],
    ["subject","code"], { codePrefix: "CS", codeStart: 5010, include: { account: { select: { id: true, name: true } }, contact: { select: { id: true, name: true } }, owner: { select: { id: true, name: true } } } }),
  campaigns: R("campaign",
    ["name","type","status","budget","sent","opens","clicks","leads","revenue","startDate","ownerId"],
    ["name","code"], { codePrefix: "CM", codeStart: 6007, include: { owner: { select: { id: true, name: true } } } }),
  tasks: R("task",
    ["subject","status","priority","dueDate","relatedType","relatedId","relatedName","ownerId"],
    ["subject","code","relatedName"], { codePrefix: "TK", codeStart: 7009, include: { owner: { select: { id: true, name: true } } } }),
  knowledge: R("knowledgeArticle",
    ["title","category","body","views","helpful"],
    ["title","category","code"], { codePrefix: "KB", codeStart: 8007 }),
  segments: R("segment", ["name","criteria","members"], ["name","code"], { codePrefix: "SG", codeStart: 5 }),
  journeys: R("journey", ["name","status","entry","stats"], ["name"],
    { include: { steps: { orderBy: { position: "asc" } } } }),
  agents: R("agent",
    ["name","cloud","role","color","enabled","activated","autonomy","instructions","status","canDelete","canSendExternal","canAdmin"],
    ["name","cloud","role","code"],
    { codePrefix: "AG", codeStart: 7, include: { tools: true, rules: { orderBy: { createdAt: "asc" } }, _count: { select: { runs: true } } } }),
  flows: R("flow",
    ["name","type","status","objectName","trigger","schedule"],
    ["name","code"], { codePrefix: "FL", codeStart: 6, include: { elements: { orderBy: { position: "asc" } }, _count: { select: { runs: true } } } }),
  // passwordHash / plan / company / planStartedAt are deliberately NOT
  // writable here: passwords and plan changes go through lib/auth.ts only.
  users: R("user",
    ["name","username","email","title","department","phone","active","frozen","profileId","roleId","managerId"],
    ["name","email","code"], { codePrefix: "US", codeStart: 6, include: { profile: { select: { id: true, name: true } }, role: { select: { id: true, name: true } } } }),
  profiles: R("profile", ["name","agentCreate","agentRun"], ["name","code"],
    { codePrefix: "PF", codeStart: 7, orderBy: { code: "asc" }, include: { permissions: true, _count: { select: { users: true } } } }),
  roles: R("role", ["name","parentId"], ["name","code"],
    { codePrefix: "RL", codeStart: 6, orderBy: { code: "asc" }, include: { parent: { select: { id: true, name: true } }, _count: { select: { users: true } } } }),
  "permission-sets": R("permissionSet", ["name","description"], ["name","code"], { codePrefix: "PS", codeStart: 4, orderBy: { code: "asc" } }),
  groups: R("group", ["name","type","description"], ["name"],
    { orderBy: { name: "asc" }, include: { members: { include: { user: { select: { id: true, name: true } } } } } }),
  integrations: R("integration", ["name","description","color","connected","config"], ["name","key"],
    { include: { _count: { select: { events: true } } } }),
  templates: R("emailTemplate", ["name","channel","subject","body"], ["name","code"], { codePrefix: "TP", codeStart: 6 }),
  approvals: R("approvalRequest", ["recordName","actionType","requestedBy","status"], ["recordName","requestedBy","status"],
    { include: { process: true }, orderBy: { createdAt: "desc" } }),
  "approval-processes": R("approvalProcess", ["name","objectName","approverName","active"], ["name","code"], { codePrefix: "AP", codeStart: 3, orderBy: { code: "asc" } }),
  "prompt-history": R("promptHistory", ["prompt","intent","result","status"], ["prompt","intent"],
    { include: { agent: { select: { id: true, name: true } } }, orderBy: { createdAt: "desc" } }),
  audit: R("auditLog", ["actorName","action","entityType","entityId"], ["actorName","action"], { orderBy: { createdAt: "desc" } }),
  activities: R("activity", ["actorName","isAgent","text","relatedType","relatedId","relatedName","agentId"], ["actorName","text","relatedName"], { orderBy: { createdAt: "desc" } }),
  "agent-runs": R("agentRun", ["task","status","output"], ["task","status"],
    { include: { agent: { select: { id: true, name: true, code: true } } }, orderBy: { startedAt: "desc" } }),
  "flow-runs": R("flowRun", ["recordName","status","detail"], ["recordName","status"],
    { include: { flow: { select: { id: true, name: true } } }, orderBy: { createdAt: "desc" } }),
  "setup-items": R("setupItem", ["category","name","description","members"], ["name","category"]),
  "web-submissions": R("webSubmission", ["kind","status"], ["kind","status"], { orderBy: { createdAt: "desc" } }),
  "custom-objects": R("customObject", ["apiName","label"], ["apiName","label"],
    { include: { fields: true, _count: { select: { records: true } } } }),
  "validation-rules": R("validationRule", ["name","objectName","formula","error","active"], ["name","code"], { codePrefix: "VR", codeStart: 3, orderBy: { code: "asc" } }),
  dashboards: R("savedDashboard", ["name","config"], ["name"]),
  notes: R("orgNote", ["body"], ["body"]),
  "sharing-settings": R("sharingSetting", ["objectName","access"], ["objectName"], { orderBy: { objectName: "asc" } }),
  "org-settings": R("orgSetting", ["key","value"], ["key"], { orderBy: { key: "asc" } }),
};

const NUMERIC = new Set(["score","employees","revenue","amount","probability","slaHours","csat","budget","sent","opens","clicks","leads","members","views","helpful"]);
const BOOLEAN = new Set(["enabled","activated","canDelete","canSendExternal","canAdmin","active","frozen","agentCreate","agentRun","connected","isAgent","required"]);
const DATES = new Set(["closeDate","dueDate","startDate"]);

export function cleanInput(def: ResourceDef, body: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const f of def.fields) {
    if (!(f in body)) continue;
    let v = body[f];
    if (v === "") v = null;
    if (v !== null && NUMERIC.has(f)) v = Number(v);
    if (v !== null && BOOLEAN.has(f)) v = v === true || v === "true" || v === "on";
    if (v !== null && DATES.has(f)) v = new Date(String(v));
    out[f] = v;
  }
  return out;
}

/** Recursively remove credential fields so they can never reach an API response. */
export function stripSensitive<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripSensitive) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "passwordHash" || k === "tokenHash") continue;
      out[k] = stripSensitive(v);
    }
    return out as T;
  }
  return value;
}

const WRITE_METHODS = new Set(["create", "createMany", "update", "updateMany", "upsert"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function delegate(def: ResourceDef): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw: any = (prisma as any)[def.delegate];
  // Wrap every delegate call: strip passwordHash/tokenHash from results
  // (covers list, detail, create and update responses in both resource
  // routes), and for users refuse credential/plan fields in write payloads
  // even if a caller bypasses cleanInput's allow-list.
  return new Proxy(raw, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== "function") return value;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return async (...args: any[]) => {
        if (def.delegate === "user" && WRITE_METHODS.has(String(prop)) && args[0]) {
          for (const key of ["data", "create", "update"] as const) {
            const payload = args[0][key];
            if (payload && typeof payload === "object" && !Array.isArray(payload)) {
              delete payload.passwordHash;
              delete payload.plan;
              delete payload.planStartedAt;
            }
          }
        }
        return stripSensitive(await value.apply(target, args));
      };
    },
  });
}

export async function nextCode(def: ResourceDef): Promise<string | undefined> {
  if (!def.codePrefix) return undefined;
  const d = delegate(def);
  const last = await d.findFirst({
    where: { code: { startsWith: `${def.codePrefix}-` } },
    orderBy: { code: "desc" },
    select: { code: true },
  });
  const lastNum = last ? parseInt(String(last.code).split("-")[1] ?? "0", 10) : 0;
  const n = Math.max(lastNum + 1, def.codeStart ?? 1);
  return `${def.codePrefix}-${n}`;
}

export async function audit(actorName: string, action: string, entityType?: string, entityId?: string) {
  try {
    await prisma.auditLog.create({ data: { actorName, action, entityType, entityId } });
  } catch {
    /* audit must never break the main operation */
  }
}

export function jsonError(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}
