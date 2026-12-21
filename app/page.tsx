"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const AgentPanel = dynamic(() => import("@/components/AgentPanel"), { ssr: false });
const FlowBuilder = dynamic(() => import("@/components/FlowBuilder"), { ssr: false });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
type AuthUser = { id: string; name: string; email: string; plan: string; company?: string | null; profile?: string | null };
type Limits = { maxAgents?: number; maxUsers?: number; clouds?: string[] };

const PAGE_SIZE = 12;

const APPS: Record<string, { color: string; cloud: string; desc: string; tabs: string[] }> = {
  Sales: { color: "#0066ff", cloud: "Sales", desc: "Leads, accounts, contacts, pipeline and forecasting.", tabs: ["home", "leads", "accounts", "contacts", "opportunities", "tasks", "reports", "agents", "command"] },
  Service: { color: "#b25e09", cloud: "Service", desc: "Cases, knowledge base, SLAs and customer satisfaction.", tabs: ["home", "cases", "knowledge", "accounts", "contacts", "reports", "agents", "command"] },
  Marketing: { color: "#ba0517", cloud: "Marketing", desc: "Campaigns, journeys, segments and performance analytics.", tabs: ["home", "campaigns", "journeys", "segments", "leads", "reports", "agents", "command"] },
  "Agent Studio": { color: "#6b3fa0", cloud: "Agents", desc: "Create, train and run autonomous agents across every cloud.", tabs: ["agents", "ai-models", "command", "approvals", "prompt-history", "home", "reports", "setup"] },
};
const TAB_LABEL: Record<string, string> = {
  home: "Home", command: "AI Command", leads: "Leads", accounts: "Accounts", contacts: "Contacts",
  opportunities: "Opportunities", cases: "Cases", knowledge: "Knowledge", campaigns: "Campaigns",
  journeys: "Journeys", segments: "Segments", tasks: "Tasks", reports: "Reports",
  agents: "Agents", "ai-models": "AI Models", setup: "Setup", plans: "Plans", "prompt-history": "Prompt History", approvals: "Approvals",
};
/** Which cloud each entity belongs to (for plan gating). */
const ENTITY_CLOUD: Record<string, string> = {
  leads: "Sales", accounts: "Sales", contacts: "Sales", opportunities: "Sales", tasks: "Sales",
  cases: "Service", knowledge: "Service",
  campaigns: "Marketing", journeys: "Marketing", segments: "Marketing",
};

type Field = [string, string, ("text" | "number" | "date" | "textarea" | string[] | string)?];
type EntityCfg = { label: string; singular: string; icon: string; color: string; columns: [string, string][]; fields: Field[]; filterField?: string };

const ENTITIES: Record<string, EntityCfg> = {
  leads: { label: "Leads", singular: "Lead", icon: "🎯", color: "#0b827c", filterField: "status",
    columns: [["name", "Name"], ["company", "Company"], ["status", "Status"], ["rating", "Rating"], ["aiLeadScore", "AI Score"], ["aiGrade", "AI Grade"], ["ownerName", "Owner"]],
    fields: [["name", "Name"], ["company", "Company"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"], ["status", "Status", ["New", "Working", "Qualified", "Nurturing", "Converted"]], ["rating", "Rating", ["Hot", "Warm", "Cold"]], ["score", "Score", "number"], ["source", "Source"], ["industry", "Industry"], ["employees", "Employees", "number"], ["ownerName", "Owner"]] },
  accounts: { label: "Accounts", singular: "Account", icon: "🏢", color: "#7f4fc9", filterField: "type",
    columns: [["name", "Name"], ["industry", "Industry"], ["type", "Type"], ["revenue", "Revenue"], ["health", "Health"], ["aiChurnRisk", "AI Churn Risk %"]],
    fields: [["name", "Name"], ["industry", "Industry"], ["type", "Type", ["Customer", "Prospect", "Partner"]], ["revenue", "Revenue", "number"], ["employees", "Employees", "number"], ["city", "City"], ["phone", "Phone"], ["health", "Health", ["Healthy", "Watch", "At Risk"]]] },
  contacts: { label: "Contacts", singular: "Contact", icon: "👤", color: "#0176d3",
    columns: [["name", "Name"], ["accountName", "Account"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"]],
    fields: [["name", "Name"], ["accountId", "Account", "relation:accounts"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"]] },
  opportunities: { label: "Opportunities", singular: "Opportunity", icon: "💰", color: "#2e844a", filterField: "stage",
    columns: [["name", "Name"], ["accountName", "Account"], ["amount", "Amount"], ["stage", "Stage"], ["aiWinProbability", "AI Win %"], ["closeDate", "Close Date"]],
    fields: [["name", "Name"], ["accountId", "Account", "relation:accounts"], ["contactId", "Contact", "relation:contacts"], ["amount", "Amount", "number"], ["stage", "Stage", ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"]], ["probability", "Probability %", "number"], ["closeDate", "Close Date", "date"], ["type", "Type", ["New Business", "Expansion", "Renewal"]]] },
  cases: { label: "Cases", singular: "Case", icon: "🎧", color: "#b25e09", filterField: "status",
    columns: [["subject", "Subject"], ["accountName", "Account"], ["status", "Status"], ["priority", "Priority"], ["aiPriority", "AI Priority"], ["aiSentiment", "AI Sentiment"]],
    fields: [["subject", "Subject"], ["accountId", "Account", "relation:accounts"], ["contactId", "Contact", "relation:contacts"], ["status", "Status", ["New", "Working", "Escalated", "Closed"]], ["priority", "Priority", ["Low", "Medium", "High", "Critical"]], ["origin", "Origin", ["Email", "Phone", "Web", "Chat"]], ["slaHours", "SLA Hours", "number"]] },
  campaigns: { label: "Campaigns", singular: "Campaign", icon: "📣", color: "#ba0517", filterField: "status",
    columns: [["name", "Name"], ["type", "Type"], ["status", "Status"], ["budget", "Budget"], ["leads", "Leads"], ["revenue", "Revenue"]],
    fields: [["name", "Name"], ["type", "Type", ["Email", "Webinar", "Paid Social", "Email Journey", "Event"]], ["status", "Status", ["Draft", "Planned", "Active", "Completed"]], ["budget", "Budget", "number"], ["startDate", "Start Date", "date"]] },
  tasks: { label: "Tasks", singular: "Task", icon: "✅", color: "#4bc076", filterField: "status",
    columns: [["subject", "Subject"], ["relatedName", "Related"], ["status", "Status"], ["priority", "Priority"], ["dueDate", "Due"]],
    fields: [["subject", "Subject"], ["relatedName", "Related To"], ["status", "Status", ["Not Started", "In Progress", "Completed"]], ["priority", "Priority", ["Low", "Medium", "High"]], ["dueDate", "Due Date", "date"]] },
  knowledge: { label: "Knowledge", singular: "Article", icon: "📚", color: "#014486", filterField: "category",
    columns: [["title", "Title"], ["category", "Category"], ["views", "Views"], ["helpful", "Helpful %"]],
    fields: [["title", "Title"], ["category", "Category", ["General", "Sales", "Service", "Marketing", "Agents", "Billing"]], ["body", "Body", "textarea"]] },
  segments: { label: "Segments", singular: "Segment", icon: "🧩", color: "#0176d3",
    columns: [["name", "Name"], ["criteria", "Criteria"], ["members", "Members"]],
    fields: [["name", "Name"], ["criteria", "Criteria"], ["members", "Members", "number"]] },
  journeys: { label: "Journeys", singular: "Journey", icon: "🛤️", color: "#0b827c", filterField: "status",
    columns: [["name", "Journey"], ["status", "Status"], ["entry", "Entry"], ["stats", "Stats"]],
    fields: [["name", "Name"], ["status", "Status", ["Draft", "Active", "Paused"]], ["entry", "Entry Source"], ["stats", "Stats"]] },
  "prompt-history": { label: "Prompt History", singular: "Prompt", icon: "🕘", color: "#014486", filterField: "status",
    columns: [["prompt", "Prompt"], ["intent", "Intent"], ["status", "Status"], ["result", "Result"], ["createdAt", "When"]],
    fields: [] },
};

/* ---------------- plans ---------------- */
type Plan = { name: string; price: number; tagline: string; features: string[] };
// Mirrors the backend plan catalog (lib/plans.ts / GET /api/plans).
const PLANS: Plan[] = [
  {
    name: "Basic", price: 25, tagline: "For small teams getting their sales pipeline organised.",
    features: ["Sales Cloud: leads, accounts, contacts, opportunities", "Up to 5 users", "Up to 2 AI agents", "Basic automation", "Community support"],
  },
  {
    name: "Standard", price: 100, tagline: "For growing teams that need sales and service together.",
    features: ["Sales Cloud + Service Cloud (cases, knowledge, SLA)", "Up to 25 users", "Up to 6 AI agents", "Flows and integrations", "Email support"],
  },
  {
    name: "Premium", price: 195, tagline: "The full agentic CRM for teams that want everything.",
    features: ["Sales, Service and Marketing Clouds + Agent Studio", "Unlimited users", "Unlimited AI agents", "Approvals and advanced automation", "Priority support"],
  },
];
function PlanCards({ selected, current, onSelect }: { selected?: string; current?: string; onSelect?: (name: string) => void }) {
  return (
    <div className="plangrid">
      {PLANS.map((p) => {
        const isCurrent = current === p.name;
        const isSelected = selected === p.name;
        const cls = `plancard${isCurrent ? " current" : isSelected ? " selected" : ""}`;
        const body = (
          <>
            <h3>{p.name} {isCurrent && <span className="pill green">Current plan</span>}{!isCurrent && isSelected && <span className="pill">Selected</span>}</h3>
            <div className="mut small" style={{ marginBottom: 6 }}>{p.tagline}</div>
            <div className="price">${p.price}</div>
            <div className="per">USD / user / month, billed annually</div>
            <ul>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
          </>
        );
        return onSelect ? (
          <button key={p.name} type="button" className={cls} onClick={() => onSelect(p.name)} aria-pressed={isSelected}>{body}</button>
        ) : (
          <div key={p.name} className={cls}>{body}</div>
        );
      })}
    </div>
  );
}

/* ---------------- API layer ---------------- */
const cache = new Map<string, { data: Row; ts: number }>();
const TTL = 15_000;
function geminiKey(): string {
  try {
    return localStorage.getItem("nuraxo_gemini_key") ?? localStorage.getItem("nuraxo-gemini-key") ?? "";
  } catch { return ""; }
}
class ApiError extends Error { status: number; constructor(msg: string, status: number) { super(msg); this.status = status; } }
async function api(path: string, opts: RequestInit = {}, fresh = false): Promise<Row> {
  const isGet = !opts.method || opts.method === "GET";
  if (isGet && !fresh) {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.ts < TTL) return hit.data;
  }
  const key = geminiKey();
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(key ? { "x-gemini-key": key } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(json.error ?? json.message ?? `Request failed (${res.status})`, res.status);
  if (isGet) cache.set(path, { data: json, ts: Date.now() });
  else cache.clear();
  return json;
}
const post = (path: string, body: Row) => api(path, { method: "POST", body: JSON.stringify(body) });
const post2 = post;
const patch = (path: string, body: Row) => api(path, { method: "PATCH", body: JSON.stringify(body) });
const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function fmt(key: string, v: Row): string {
  if (v === null || v === undefined || v === "") return "—";
  if (key === "amount" || key === "revenue" || key === "budget") return `$${Number(v).toLocaleString()}`;
  if (/Date$|At$/.test(key)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  }
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}
function pillClass(v: string): string {
  if (["Hot", "Critical", "At Risk", "Escalated", "Closed Lost", "failed"].includes(v)) return "pill red";
  if (["Active", "Healthy", "Closed Won", "Completed", "Approved", "Converted", "completed"].includes(v)) return "pill green";
  if (["Warm", "High", "Watch", "Working", "Pending", "Negotiation", "Proposal", "queued", "awaiting_approval"].includes(v)) return "pill amber";
  if (["running"].includes(v)) return "pill green";
  if (["New", "Discovery", "Draft", "Planned"].includes(v)) return "pill";
  return "pill grey";
}
const isPill = (k: string) => ["status", "rating", "priority", "health", "stage", "type"].includes(k);
const initials = (name?: string) => (name ?? "?").split(/\s+/).map((s) => s[0]).slice(0, 2).join("").toUpperCase();
function cloudAllowed(limits: Limits | null, cloud: string): boolean {
  if (!limits?.clouds?.length) return true;
  const wanted = cloud.toLowerCase();
  return limits.clouds.some((c) => String(c).toLowerCase().includes(wanted));
}

/* ---------------- auth screens ---------------- */
function Logo({ sub = true }: { sub?: boolean }) {
  return (
    <div className="logo">
      <img className="logoimg" src="/icons/nuraxo-circle-192.png" alt="Nuraxo" width={38} height={38} />
      <span>Nuraxo CRM{sub && <small>Innovate. Build. Elevate.</small>}</span>
    </div>
  );
}

function AuthScreens({ onAuthed }: { onAuthed: (user: AuthUser, limits: Limits | null) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [login, setLogin] = useState({ email: "", password: "" });
  const [reg, setReg] = useState({ name: "", email: "", company: "", password: "", plan: "Standard" });
  const [showPw, setShowPw] = useState(false);
  const [forgot, setForgot] = useState(false);

  async function finish(fallbackUser?: Row) {
    try {
      const me = await api("/api/auth/me", {}, true);
      onAuthed(me.user, me.limits ?? null);
    } catch {
      if (fallbackUser) onAuthed(fallbackUser as AuthUser, null);
      else setError("Signed in, but could not load your profile. Please refresh.");
    }
  }
  async function doLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const json = await post("/api/auth/login", { email: login.email.trim(), password: login.password });
      await finish(json.user);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401
        ? "Incorrect email or password. Please check and try again."
        : errMsg(err, "Login failed. Please try again."));
    } finally { setBusy(false); }
  }
  async function doRegister(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const json = await post("/api/auth/register", {
        name: reg.name.trim(), email: reg.email.trim(), company: reg.company.trim(),
        password: reg.password, plan: reg.plan,
      });
      await finish(json.user);
    } catch (err) {
      setError(errMsg(err, "Registration failed. Please try again."));
    } finally { setBusy(false); }
  }

  return (
    <div className="authwrap">
      <div className="authbar"><Logo /><span className="spacer" /><span className="mut small">by Nuraxtech</span></div>
      <div className="authmain">
        {mode === "login" ? (
          <form className="authcard" onSubmit={(e) => void doLogin(e)}>
            <h1>Welcome back</h1>
            <div className="sub">Log in to your Nuraxo CRM workspace.</div>
            {error && <div className="autherr" role="alert">{error}</div>}
            <label className="f"><span>Email</span>
              <input type="email" required autoComplete="email" placeholder="you@company.com" value={login.email}
                onChange={(e) => setLogin({ ...login, email: e.target.value })} />
            </label>
            <label className="f"><span>Password</span>
              <input type={showPw ? "text" : "password"} required autoComplete="current-password" placeholder="Your password" value={login.password}
                onChange={(e) => setLogin({ ...login, password: e.target.value })} />
            </label>
            <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
              <button type="button" className="btn sm" onClick={() => setShowPw((v) => !v)}>{showPw ? "Hide password" : "Show password"}</button>
              <button type="button" className="btn sm" onClick={() => setForgot((v) => !v)}>Forgot password?</button>
            </div>
            {forgot && (
              <div className="authnote" role="note" style={{ marginBottom: 8 }}>
                Email password reset is not configured for this workspace, so there is no reset link to send.
                Ask your workspace admin to reset it in Setup → Users, or log in and use Profile → Change password.
              </div>
            )}
            <button className="btn primary big" type="submit" disabled={busy}>{busy ? "Logging in…" : "Log in"}</button>
            <div className="authswitch">
              New to Nuraxo CRM? <button type="button" onClick={() => { setMode("register"); setError(""); }}>Create an account</button>
            </div>
          </form>
        ) : (
          <form className="authcard wide-card" onSubmit={(e) => void doRegister(e)}>
            <h1>Create your workspace</h1>
            <div className="sub">Pick a plan and start in seconds. Prices in USD per user/month, billed annually.</div>
            {error && <div className="autherr" role="alert">{error}</div>}
            <div className="formgrid">
              <label className="f"><span>Full name</span>
                <input required autoComplete="name" placeholder="Your name" value={reg.name}
                  onChange={(e) => setReg({ ...reg, name: e.target.value })} />
              </label>
              <label className="f"><span>Work email</span>
                <input type="email" required autoComplete="email" placeholder="you@company.com" value={reg.email}
                  onChange={(e) => setReg({ ...reg, email: e.target.value })} />
              </label>
              <label className="f"><span>Company</span>
                <input required autoComplete="organization" placeholder="Company name" value={reg.company}
                  onChange={(e) => setReg({ ...reg, company: e.target.value })} />
              </label>
              <label className="f"><span>Password (min. 8 characters)</span>
                <input type={showPw ? "text" : "password"} required minLength={8} autoComplete="new-password" placeholder="Choose a password" value={reg.password}
                  onChange={(e) => setReg({ ...reg, password: e.target.value })} />
              </label>
            </div>
            <div className="kpilabel" style={{ margin: "16px 0 8px" }}>Choose your plan</div>
            <PlanCards selected={reg.plan} onSelect={(name) => setReg({ ...reg, plan: name })} />
            <div className="authnote" style={{ marginBottom: 8 }}>No card is charged — plan selection only.</div>
            <button type="button" className="btn sm" style={{ marginBottom: 6 }} onClick={() => setShowPw((v) => !v)}>{showPw ? "Hide password" : "Show password"}</button>
            <button className="btn primary big" type="submit" disabled={busy}>
              {busy ? "Creating workspace…" : `Create workspace · ${reg.plan} plan`}
            </button>
            <div className="authswitch">
              Already have an account? <button type="button" onClick={() => { setMode("login"); setError(""); }}>Log in</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function UpgradeNotice({ cloud, plan, goPlans }: { cloud: string; plan?: string; goPlans: () => void }) {
  return (
    <div className="card upgrade">
      <span className="oi lg" style={{ background: "#0066ff" }}>🔒</span>
      <h2>{cloud} Cloud is not in your {plan ?? "current"} plan</h2>
      <p className="mut">Upgrade your plan to unlock {cloud} Cloud data, agents and reports. No payment is taken in this demo — plan selection only.</p>
      <button className="btn primary" onClick={goPlans}>View plans</button>
    </div>
  );
}

function PlansView({ user, limits, toast }: { user: AuthUser; limits: Limits | null; toast: (t: string, e?: boolean) => void }) {
  const [busyPlan, setBusyPlan] = useState("");
  async function requestPlan(plan: string) {
    if (!confirm(`Request a plan change from ${user.plan} to ${plan}? No payment is taken; an admin approves and applies it.`)) return;
    setBusyPlan(plan);
    try {
      const json = await post("/api/plan-request", { plan });
      toast(json.note ?? `Plan change to ${plan} requested.`);
    } catch (e) { toast(errMsg(e, "Plan request failed"), true); }
    finally { setBusyPlan(""); }
  }
  return (
    <div>
      <div className="pagehead">
        <div>
          <h1>Plans & Pricing</h1>
          <div className="sub">USD per user/month, billed annually — comparable to Salesforce editions, built for agent-first teams.</div>
        </div>
        <span className="spacer" />
        <span className="planbadge">{user.plan} plan</span>
      </div>
      <PlanCards current={user.plan} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "4px 0 16px" }}>
        {PLANS.map((p) => (
          <button key={p.name} className="btn" disabled={p.name === user.plan || busyPlan !== ""}
            title={p.name === user.plan ? "This is your current plan" : `Request ${p.name} plan (no payment taken)`}
            onClick={() => void requestPlan(p.name)}>
            {p.name === user.plan ? `${p.name} — current plan` : busyPlan === p.name ? "Requesting…" : `Request ${p.name} plan`}
          </button>
        ))}
      </div>
      <div className="card">
        <div className="chead"><h2>Your current limits</h2></div>
        <div className="cbody">
          <div className="formgrid">
            <div><div className="kpilabel">Plan</div><div>{user.plan}</div></div>
            <div><div className="kpilabel">Company</div><div>{user.company ?? "—"}</div></div>
            <div><div className="kpilabel">Max agents</div><div>{fmtLimit(limits?.maxAgents)}</div></div>
            <div><div className="kpilabel">Max users</div><div>{fmtLimit(limits?.maxUsers)}</div></div>
            <div className="wide"><div className="kpilabel">Clouds included</div><div>{limits?.clouds?.join(", ") ?? "All clouds"}</div></div>
          </div>
          <p className="mut" style={{ marginBottom: 0 }}>No payment is taken here — this is plan selection only. Use a Request plan button above — it lands in the Approvals inbox for an admin to apply.</p>
        </div>
      </div>
    </div>
  );
}

/* ---------------- main app ---------------- */
export default function Page() {
  const [auth, setAuth] = useState<"checking" | "out" | "in">("checking");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [app, setApp] = useState("Sales");
  const [view, setView] = useState("home");
  const [dash, setDash] = useState<Row>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [kanban, setKanban] = useState(false);
  const [record, setRecord] = useState<Row>(null);
  const [editing, setEditing] = useState<Row>(null);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [search, setSearch] = useState("");
  const [searchHits, setSearchHits] = useState<Row[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifCount, setNotifCount] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const notifRef = useRef<HTMLDivElement>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((text: string, error = false) => {
    setToast({ text, error });
    setTimeout(() => setToast(null), 4200);
  }, []);

  const signOutLocal = useCallback(() => {
    cache.clear();
    setUser(null); setLimits(null); setDash(null); setAuth("out");
  }, []);

  // Login opens first: ask the server who we are before showing any CRM data.
  useEffect(() => {
    const density = localStorage.getItem("nuraxo-density");
    if (density === "comfortable") document.documentElement.className = "density-comfortable";
    void (async () => {
      try {
        const me = await api("/api/auth/me", {}, true);
        setUser(me.user); setLimits(me.limits ?? null); setAuth("in");
      } catch {
        setAuth("out"); // 401 (or auth API unreachable) -> login screen
      }
    })();
  }, []);

  const loadDash = useCallback(async (fresh = false) => {
    try { setDash(await api("/api/dashboard", {}, fresh)); }
    catch (e) { if (e instanceof ApiError && e.status === 401) signOutLocal(); }
  }, [signOutLocal]);

  const loadList = useCallback(async (entity: string, q = "", f = "", p = 1, fresh = false) => {
    const cfg = ENTITIES[entity];
    if (!cfg) return;
    setLoading(true);
    const params = new URLSearchParams({ limit: String(pageSize), page: String(p) });
    if (q) params.set("q", q);
    if (f && cfg.filterField) params.set(cfg.filterField, f);
    try {
      const json = await api(`/api/${entity}?${params}`, {}, fresh);
      setRows(json.data ?? []);
      setTotal(json.total ?? json.count ?? (json.data?.length ?? 0));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) signOutLocal();
      else showToast(errMsg(e, "Load failed"), true);
    } finally { setLoading(false); }
  }, [showToast, signOutLocal, pageSize]);

  // After login: dashboard + idle prefetch of main clouds for instant tab switches.
  useEffect(() => {
    if (auth !== "in") return;
    void loadDash();
    const idle = (window as Row).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 600));
    idle(() => {
      for (const e of ["leads", "accounts", "opportunities", "cases", "campaigns", "tasks"]) {
        void api(`/api/${e}?limit=${PAGE_SIZE}&page=1`).catch(() => undefined);
      }
    });
  }, [auth, loadDash]);

  useEffect(() => {
    if (auth !== "in") return;
    void api("/api/notifications", {}, true).then((j) => setNotifCount(j.unread ?? 0)).catch(() => undefined);
  }, [auth, view]);

  useEffect(() => {
    if (auth !== "in") return;
    setPage(1); setFilter(""); setQuery(""); setKanban(false);
    if (ENTITIES[view]) void loadList(view, "", "", 1);
    if (view === "home" || view === "reports") void loadDash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, auth]);

  useEffect(() => {
    if (auth === "in" && ENTITIES[view]) void loadList(view, query, filter, 1, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSize]);

  // open record from the agent panel / global search
  useEffect(() => {
    const handler = (e: Event) => {
      const hit = (e as CustomEvent).detail as Row;
      if (hit?.type === "agents") { setApp("Agent Studio"); setView("agents"); return; }
      if (hit?.type && ENTITIES[hit.type]) {
        setView(hit.type);
        void api(`/api/${hit.type}/${hit.id}`, {}, true)
          .then((j) => setRecord({ entity: hit.type, ...(j.data ?? j) }))
          .catch(() => undefined);
      }
    };
    window.addEventListener("nuraxo:open", handler);
    return () => window.removeEventListener("nuraxo:open", handler);
  }, []);

  // close avatar menu on outside click
  useEffect(() => {
    if (!menuOpen && !notifOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen, notifOpen]);

  function onSearch(v: string) {
    setSearch(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (!v.trim()) { setSearchHits([]); return; }
    searchTimer.current = setTimeout(() => {
      void api(`/api/search?q=${encodeURIComponent(v)}`, {}, true)
        .then((j) => setSearchHits(j.data ?? []))
        .catch(() => setSearchHits([]));
    }, 220);
  }

  async function logout() {
    setMenuOpen(false);
    try { await post("/api/auth/logout", {}); } catch { /* session may already be gone */ }
    signOutLocal();
  }

  async function saveRecord(entity: string, values: Row, id?: string) {
    if (id) setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...values } : r))); // optimistic
    try {
      const json = id ? await patch(`/api/${entity}/${id}`, values) : await post(`/api/${entity}`, values);
      showToast(`${ENTITIES[entity].singular} ${json.data?.code ?? ""} saved${json.verified ? " ✓ verified" : ""}.`);
      setEditing(null);
      void loadList(entity, query, filter, page, true);
      void loadDash(true);
    } catch (e) {
      showToast(errMsg(e, "Save failed"), true);
      void loadList(entity, query, filter, page, true);
    }
  }

  async function deleteRecord(entity: string, row: Row) {
    if (!confirm(`Delete ${row.code ?? row.name ?? row.subject ?? "this record"}?`)) return;
    setRows((rs) => rs.filter((r) => r.id !== row.id)); // optimistic
    setRecord(null);
    try {
      await api(`/api/${entity}/${row.id}`, { method: "DELETE" });
      showToast(`Deleted ${row.code ?? ""} ✓ verified.`);
      void loadDash(true);
    } catch (e) {
      showToast(errMsg(e, "Delete failed"), true);
      void loadList(entity, query, filter, page, true);
    }
  }

  if (auth === "checking") {
    return (
      <div className="authwrap">
        <div className="authbar"><Logo /></div>
        <div className="authmain"><div className="authcard"><div className="skeleton" /><div className="skeleton" /><div className="mut small">Loading Nuraxo CRM…</div></div></div>
      </div>
    );
  }
  if (auth === "out" || !user) {
    return <AuthScreens onAuthed={(u, l) => { setUser(u); setLimits(l); setView("home"); setAuth("in"); }} />;
  }

  const tabs = APPS[app].tabs;
  const pendingApprovals = dash?.kpis?.pendingApprovals ?? 0;
  const entityCloud = ENTITY_CLOUD[view];
  const gated = Boolean(entityCloud && !cloudAllowed(limits, entityCloud));
  const appGated = !cloudAllowed(limits, APPS[app].cloud) && APPS[app].cloud !== "Agents";

  return (
    <div>
      <header className="topbar">
        <Logo />
        <span className="launcher" title="App Launcher" aria-hidden="true">⠿</span>
        <select
          className="appbtn"
          value={app}
          aria-label="App Launcher"
          onChange={(e) => { setApp(e.target.value); setView(APPS[e.target.value].tabs[0]); }}
        >
          {Object.keys(APPS).map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <div className="searchbox">
          <input placeholder="Search leads, accounts, cases, agents… (Enter for all results)" value={search}
            onChange={(e) => onSearch(e.target.value)} aria-label="Global search"
            onKeyDown={(e) => {
              if (e.key === "Enter" && search.trim()) { setSearchQuery(search.trim()); setSearchHits([]); setView("search"); }
              if (e.key === "Escape") { setSearch(""); setSearchHits([]); }
            }} />
          {search.trim() && (
            <div className="searchresults">
              {searchHits.map((h) => (
                <button key={`${h.type}-${h.id}`} onClick={() => { setSearch(""); setSearchHits([]); window.dispatchEvent(new CustomEvent("nuraxo:open", { detail: h })); }}>
                  <b>{h.code ?? ""}</b> {h.label} <span className="mut small">({h.type})</span>
                </button>
              ))}
              {searchHits.length === 0 && <div className="mut small" style={{ padding: "8px 10px" }}>No quick matches — press Enter to search every object.</div>}
              <button onClick={() => { setSearchQuery(search.trim()); setSearchHits([]); setView("search"); }}>
                <b>See all results for “{search.trim()}”</b>
              </button>
              <button onClick={() => { setSearch(""); setSearchHits([]); }}>Clear search</button>
            </div>
          )}
        </div>
        <div className="topactions">
          <button className="appbtn" onClick={() => setView("command")}>✦ AI Command</button>
          <button className="appbtn" onClick={() => { setApp("Agent Studio"); setView("approvals"); }}>
            ✓ Approvals{pendingApprovals ? ` (${pendingApprovals})` : ""}
          </button>
          <div className="userchip" ref={notifRef}>
            <button className="appbtn" aria-label="Notifications" title="Notifications: approvals, due tasks, failed runs, recent activity"
              onClick={() => setNotifOpen((o) => !o)}>
              🔔{notifCount ? ` (${notifCount})` : ""}
            </button>
            {notifOpen && (
              <NotificationsPanel
                onClose={() => setNotifOpen(false)}
                go={(v, hit) => {
                  setNotifOpen(false);
                  if (hit) window.dispatchEvent(new CustomEvent("nuraxo:open", { detail: hit }));
                  else setView(v);
                }}
              />
            )}
          </div>
          <div className="userchip" ref={menuRef}>
            <div className="uname">
              {user.name}
              <div><span className="planbadge">{user.plan}</span></div>
            </div>
            <button className="avatar" title={`${user.name} — ${user.plan} plan`} aria-label="Account menu" onClick={() => setMenuOpen((o) => !o)}>
              {initials(user.name)}
            </button>
            {menuOpen && (
              <div className="usermenu" role="menu">
                <div className="uhead">
                  <b>{user.name}</b>
                  <div className="mut small">{user.email}</div>
                  <div className="mut small">{user.company ?? ""} · <span className="planbadge">{user.plan}</span></div>
                </div>
                <button onClick={() => { setMenuOpen(false); setView("profile"); }}>My Profile & Password</button>
                <button onClick={() => { setMenuOpen(false); setView("plans"); }}>Plans & Pricing</button>
                <button onClick={() => { setMenuOpen(false); setView("setup"); }}>Setup</button>
                <button onClick={() => {
                  const comfortable = document.documentElement.className !== "density-comfortable";
                  document.documentElement.className = comfortable ? "density-comfortable" : "density-compact";
                  localStorage.setItem("nuraxo-density", comfortable ? "comfortable" : "compact");
                  setMenuOpen(false);
                }}>Toggle density</button>
                <button onClick={() => void logout()}>Log out</button>
              </div>
            )}
          </div>
        </div>
      </header>

      <nav className="tabbar" aria-label="Cloud tabs">
        <span className="appname">{app}<span className="appcaret">▾</span></span>
        {tabs.map((t) => {
          const cloud = ENTITY_CLOUD[t];
          const locked = Boolean(cloud && !cloudAllowed(limits, cloud));
          return (
            <button key={t} className={view === t ? "active" : ""} onClick={() => setView(t)}>
              {TAB_LABEL[t] ?? t}{locked && <span className="lock" title="Not in your plan">🔒</span>}
            </button>
          );
        })}
        <span className="spacer" />
        <button className={view === "plans" ? "active" : ""} onClick={() => setView("plans")}>Plans</button>
        <button className={view === "setup" ? "active" : ""} onClick={() => setView("setup")}>⚙ Setup</button>
      </nav>

      <main className="main">
        {view === "home" && (appGated
          ? <UpgradeNotice cloud={APPS[app].cloud} plan={user.plan} goPlans={() => setView("plans")} />
          : <Home dash={dash} app={app} user={user} go={setView} toast={showToast}
              onNew={(e) => setEditing({ entity: e })}
              openRecord={(hit) => window.dispatchEvent(new CustomEvent("nuraxo:open", { detail: hit }))} />)}
        {view === "reports" && <Reports dash={dash} toast={showToast} />}
        {view === "plans" && <PlansView user={user} limits={limits} toast={showToast} />}
        {view === "command" && <CommandCenter toast={showToast} refresh={() => { void loadDash(true); }} />}
        {view === "agents" && <AgentWorkspace toast={showToast} limits={limits} refresh={() => { void loadDash(true); }} />}
        {view === "approvals" && <Approvals toast={showToast} refresh={() => { void loadDash(true); }} />}
        {view === "ai-models" && <AiModelsView toast={showToast} />}
        {view === "setup" && <Setup toast={showToast} user={user} limits={limits} />}
        {view === "search" && (
          <SearchResults query={searchQuery} onSearch={(q) => setSearchQuery(q)}
            open={(hit) => window.dispatchEvent(new CustomEvent("nuraxo:open", { detail: hit }))} />
        )}
        {view === "profile" && (
          <ProfileView user={user} limits={limits} toast={showToast} goPlans={() => setView("plans")}
            onUser={(u) => setUser((prev) => (prev ? { ...prev, ...u } : prev))} />
        )}
        {ENTITIES[view] && (gated
          ? <UpgradeNotice cloud={entityCloud} plan={user.plan} goPlans={() => setView("plans")} />
          : (
            <EntityList
              entity={view} rows={rows} total={total} loading={loading}
              query={query} filter={filter} page={page} kanban={kanban}
              setKanban={setKanban}
              onQuery={(q) => { setQuery(q); setPage(1); void loadList(view, q, filter, 1); }}
              onFilter={(f) => { setFilter(f); setPage(1); void loadList(view, query, f, 1); }}
              onPage={(p) => { setPage(p); void loadList(view, query, filter, p); }}
              toast={showToast}
              pageSize={pageSize}
              onPageSize={(n) => { setPageSize(n); setPage(1); }}
              onRefresh={() => { void loadList(view, query, filter, page, true); void loadDash(true); }}
              onNew={() => setEditing({ entity: view })}
              onOpen={(row) => {
                setRecord({ entity: view, ...row });
                void api(`/api/${view}/${row.id}`, {}, true)
                  .then((j) => setRecord((r: Row) => (r && r.id === row.id ? { entity: view, ...(j.data ?? j) } : r)))
                  .catch(() => undefined);
              }}
            />
          ))}
      </main>

      {record && (
        <RecordDrawer
          record={record}
          toast={showToast}
          userName={user.name}
          onChanged={() => { cache.clear(); void loadDash(true); if (ENTITIES[view]) void loadList(view, query, filter, page, true); }}
          onRecord={(r) => setRecord(r)}
          onClose={() => setRecord(null)}
          onEdit={() => { setEditing(record); setRecord(null); }}
          onDelete={() => void deleteRecord(record.entity, record)}
        />
      )}
      {editing && (
        <EditModal
          entity={editing.entity}
          initial={editing.id ? editing : {}}
          onClose={() => setEditing(null)}
          onSave={(values) => void saveRecord(editing.entity, values, editing.id)}
        />
      )}
      {toast && <div className={`toast${toast.error ? " error" : ""}`} role="status">{toast.text}</div>}
      <AgentPanel onChanged={() => { cache.clear(); void loadDash(true); if (ENTITIES[view]) void loadList(view, query, filter, page, true); }} />
    </div>
  );
}


/* ---------------- notifications / search / profile ---------------- */
function NotificationsPanel({ onClose, go }: { onClose: () => void; go: (view: string, hit?: Row) => void }) {
  const [items, setItems] = useState<Row[] | null>(null);
  const load = useCallback(() => {
    setItems(null);
    void api("/api/notifications", {}, true).then((j) => setItems(j.data ?? [])).catch(() => setItems([]));
  }, []);
  useEffect(load, [load]);
  const icon: Record<string, string> = { approval: "✓", task: "✅", agent: "", audit: "🕘" };
  return (
    <div className="usermenu" role="menu" style={{ minWidth: 320, maxWidth: 380 }}>
      <div className="uhead" style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <b style={{ flex: 1 }}>Notifications</b>
        <button className="btn sm" onClick={load}>Refresh</button>
        <button className="btn sm" onClick={onClose} aria-label="Close notifications">✕</button>
      </div>
      {items === null && <div className="mut small" style={{ padding: 10 }}>Loading…</div>}
      {items !== null && items.length === 0 && <div className="mut small" style={{ padding: 10 }}>All clear — no approvals, due tasks or failures.</div>}
      {(items ?? []).slice(0, 12).map((n) => (
        <button key={n.id} onClick={() => go(n.view ?? "home", n.recordType ? { type: n.recordType, id: n.recordId } : undefined)}>
          {n.kind === "agent" ? <img className="inlineicon" src="/icons/nuraxo-circle-48.png" alt="" width={18} height={18} /> : (icon[n.kind] ?? "•")} <b>{n.title}</b>
          <span className="mut small" style={{ display: "block" }}>{n.text} · {new Date(n.at).toLocaleString()}</span>
        </button>
      ))}
    </div>
  );
}

function SearchResults({ query, onSearch, open }: { query: string; onSearch: (q: string) => void; open: (hit: Row) => void }) {
  const [q, setQ] = useState(query);
  const [hits, setHits] = useState<Row[] | null>(null);
  const [typeFilter, setTypeFilter] = useState("");
  useEffect(() => { setQ(query); }, [query]);
  useEffect(() => {
    if (!query.trim()) { setHits([]); return; }
    setHits(null);
    void api(`/api/global-search?q=${encodeURIComponent(query)}`, {}, true)
      .then((j) => setHits(j.data ?? [])).catch(() => setHits([]));
  }, [query]);
  const types = Array.from(new Set((hits ?? []).map((h) => h.type)));
  const shown = (hits ?? []).filter((h) => !typeFilter || h.type === typeFilter);
  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#0176d3" }}>🔍</span>
        <div><h1>Search Results</h1><div className="sub">{hits === null ? "Searching every object…" : `${shown.length} result(s) for “${query}”`}</div></div>
      </div>
      <div className="toolbar">
        <input value={q} placeholder="Search every object…" aria-label="Search every object"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") onSearch(q.trim()); }} />
        <button className="btn primary" disabled={!q.trim()} title={q.trim() ? "Search" : "Type something to search first"} onClick={() => onSearch(q.trim())}>Search</button>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by object">
          <option value="">All objects</option>
          {types.map((t) => <option key={t} value={t}>{TAB_LABEL[t] ?? t}</option>)}
        </select>
        {typeFilter && <button className="btn" onClick={() => setTypeFilter("")}>Clear filter</button>}
      </div>
      <div className="card"><div className="cbody">
        {hits === null && <><div className="skeleton" /><div className="skeleton" /></>}
        {hits !== null && shown.length === 0 && <div className="empty">No records match “{query}”. Try a name, company or record code like LD-1001.</div>}
        {shown.map((h) => (
          <div key={`${h.type}-${h.id}`} className="taskrow">
            <span className="oi" style={{ background: ENTITIES[h.type]?.color ?? "#6b3fa0" }}>{ENTITIES[h.type]?.icon ?? "⬢"}</span>
            <div style={{ flex: 1 }}>
              <button className="rec" onClick={() => open(h)}>{h.label}</button>
              <div className="mut small">{h.code} · {TAB_LABEL[h.type] ?? h.type}{h.sub ? ` · ${h.sub}` : ""}</div>
            </div>
            <button className="btn sm" onClick={() => open(h)}>Open</button>
          </div>
        ))}
      </div></div>
    </div>
  );
}

function ProfileView({ user, limits, toast, goPlans, onUser }: {
  user: AuthUser; limits: Limits | null; toast: (t: string, e?: boolean) => void;
  goPlans: () => void; onUser: (u: Partial<AuthUser>) => void;
}) {
  const [form, setForm] = useState({ name: user.name, title: "", department: "", phone: "", company: user.company ?? "" });
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [busy, setBusy] = useState("");
  useEffect(() => {
    void api("/api/auth/profile", {}, true).then((j) => {
      const u = j.user ?? {};
      setForm({ name: u.name ?? user.name, title: u.title ?? "", department: u.department ?? "", phone: u.phone ?? "", company: u.company ?? "" });
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function saveProfile(e: React.FormEvent) {
    e.preventDefault(); setBusy("profile");
    try {
      const json = await patch("/api/auth/profile", form);
      onUser({ name: json.user.name, company: json.user.company });
      toast("Profile saved ✓ verified.");
    } catch (err) { toast(errMsg(err, "Could not save profile"), true); }
    finally { setBusy(""); }
  }
  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pw.next !== pw.confirm) { toast("New password and confirmation do not match.", true); return; }
    setBusy("password");
    try {
      const json = await post("/api/auth/change-password", { currentPassword: pw.current, newPassword: pw.next });
      setPw({ current: "", next: "", confirm: "" });
      toast(json.note ?? "Password changed.");
    } catch (err) { toast(errMsg(err, "Could not change password"), true); }
    finally { setBusy(""); }
  }
  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#0176d3" }}>{initials(user.name)}</span>
        <div><h1>My Profile & Settings</h1><div className="sub">{user.email} · {user.profile ?? "Standard User"}</div></div>
        <span className="spacer" /><span className="planbadge">{user.plan} plan</span>
      </div>
      <div className="grid g2">
        <form className="card" onSubmit={(e) => void saveProfile(e)}>
          <div className="chead"><h2>Profile</h2></div>
          <div className="cbody">
            <div className="formgrid">
              <label className="f"><span>Full name</span><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label className="f"><span>Email (sign-in, read-only)</span><input value={user.email} disabled title="Email is your sign-in identity and cannot be changed here" /></label>
              <label className="f"><span>Title</span><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
              <label className="f"><span>Department</span><input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></label>
              <label className="f"><span>Phone</span><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label className="f"><span>Company</span><input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} /></label>
            </div>
            <button className="btn primary" type="submit" disabled={busy === "profile"} style={{ marginTop: 8 }}>
              {busy === "profile" ? "Saving…" : "Save profile"}
            </button>
          </div>
        </form>
        <div style={{ display: "grid", gap: 16 }}>
          <form className="card" onSubmit={(e) => void changePassword(e)}>
            <div className="chead"><h2>Change password</h2></div>
            <div className="cbody">
              <label className="f"><span>Current password</span>
                <input type="password" required autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></label>
              <label className="f"><span>New password (min. 8 characters)</span>
                <input type="password" required minLength={8} autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></label>
              <label className="f"><span>Confirm new password</span>
                <input type="password" required autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></label>
              <button className="btn primary" type="submit" disabled={busy === "password"}>
                {busy === "password" ? "Changing…" : "Change password"}
              </button>
              <div className="mut small" style={{ marginTop: 8 }}>Other signed-in sessions are signed out when you change your password.</div>
            </div>
          </form>
          <div className="card">
            <div className="chead"><h2>Plan</h2></div>
            <div className="cbody">
              <div className="formgrid">
                <div><div className="kpilabel">Current plan</div><div><span className="planbadge">{user.plan}</span></div></div>
                <div><div className="kpilabel">Clouds</div><div>{limits?.clouds?.join(", ") ?? "All clouds"}</div></div>
                <div><div className="kpilabel">Max users</div><div>{fmtLimit(limits?.maxUsers)}</div></div>
                <div><div className="kpilabel">Max agents</div><div>{fmtLimit(limits?.maxAgents)}</div></div>
              </div>
              <button className="btn" style={{ marginTop: 8 }} onClick={goPlans}>View plans / request upgrade</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- home (simple: 4 KPIs, tasks, activity, agents) ---------------- */
function Home({ dash, app, user, go, onNew, toast, openRecord }: {
  dash: Row; app: string; user: AuthUser; go: (v: string) => void; onNew: (entity: string) => void;
  toast: (t: string, e?: boolean) => void; openRecord: (hit: Row) => void;
}) {
  const [tasks, setTasks] = useState<Row[]>([]);
  const [agents, setAgents] = useState<Row[]>([]);
  useEffect(() => {
    void api("/api/tasks?limit=25", {}, true)
      .then((j) => setTasks((j.data ?? []).filter((t: Row) => t.status !== "Completed").slice(0, 5)))
      .catch(() => undefined);
    void api("/api/agents?limit=50", {}, true)
      .then((j) => setAgents(j.data ?? []))
      .catch(() => undefined);
  }, []);
  const k = dash?.kpis;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const cards: [string, string, string][] = k
    ? [
        ["Hot Leads", String(k.hotLeads ?? 0), "leads"],
        ["Open Pipeline", `$${Number(k.pipeline ?? 0).toLocaleString()}`, "opportunities"],
        ["Open Cases", String(k.openCases ?? 0), "cases"],
        ["Active Agents", String(k.agents ?? agents.length), "agents"],
      ]
    : [];
  const running = agents.filter((a) => ["working", "running"].includes(String(a.status).toLowerCase())).length;
  const queued = agents.filter((a) => String(a.status).toLowerCase() === "queued").length;

  return (
    <div>
      <div className="pagehead">
        <div>
          <h1>{greeting}, {user.name.split(" ")[0]}</h1>
          <div className="sub">{app} Cloud · {APPS[app].desc}</div>
        </div>
        <span className="spacer" />
        <span className="planbadge">{user.plan} plan</span>
      </div>

      <div className="quickactions">
        <button className="btn primary" onClick={() => onNew("leads")}>+ New Lead</button>
        <button className="btn" onClick={() => onNew("tasks")}>+ New Task</button>
        <button className="btn" onClick={() => go("agents")}>⬢ Assign Agent Task</button>
        <button className="btn" onClick={() => go("command")}>✦ AI Command</button>
      </div>

      {!k ? (
        <div className="card"><div className="cbody"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div></div>
      ) : (
        <>
          <div className="grid g4">
            {cards.map(([label, value, target]) => (
              <button key={label} className="card" onClick={() => go(target)}>
                <div className="cbody">
                  <div className="kpilabel">{label}</div>
                  <div className="kpi">{value}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="grid g2" style={{ marginTop: 10 }}>
            <div className="card">
              <div className="chead"><h2>My Tasks</h2><span className="spacer" /><button className="btn sm" onClick={() => go("tasks")}>View all</button></div>
              <div className="cbody">
                {tasks.length === 0 && <div className="mut">No open tasks. Nice and clear.</div>}
                {tasks.map((t) => (
                  <div key={t.id} className="taskrow">
                    <button className="btn sm" title="Mark this task completed"
                      onClick={async () => {
                        setTasks((ts) => ts.filter((x) => x.id !== t.id));
                        try { await patch(`/api/tasks/${t.id}`, { status: "Completed" }); toast(`Task completed: ${t.subject}`); }
                        catch (e) { toast(errMsg(e, "Could not complete task"), true); }
                      }}>✓ Done</button>
                    <div style={{ flex: 1 }}>
                      <button className="rec" onClick={() => openRecord({ type: "tasks", id: t.id })}>{t.subject}</button>
                      <div className="mut small">{t.relatedName ?? ""}{t.dueDate ? ` · due ${fmt("dueDate", t.dueDate)}` : ""}</div>
                    </div>
                    <span className={pillClass(t.priority ?? "")}>{t.priority}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="card">
              <div className="chead"><h2>Agents</h2><span className="spacer" /><button className="btn sm" onClick={() => go("agents")}>Open workspace</button></div>
              <div className="cbody">
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                  <span className="pill green">{running} running</span>
                  <span className="pill amber">{queued} queued</span>
                  <span className="pill grey">{Math.max(agents.length - running - queued, 0)} idle</span>
                </div>
                {agents.slice(0, 5).map((a) => (
                  <div key={a.id} className="taskrow">
                    <span className={`dot ${agentDot(a)}`} />
                    <div style={{ flex: 1 }}><b>{a.name}</b><div className="mut small">{a.cloud} · {a.tasksDone ?? 0} tasks done</div></div>
                    <span className="pill grey">{a.status ?? "idle"}</span>
                  </div>
                ))}
                {agents.length === 0 && <div className="mut">No agents yet.</div>}
              </div>
            </div>
          </div>
          <div className="card" style={{ marginTop: 10 }}>
            <div className="chead"><h2>Recent Activity</h2></div>
            <div className="cbody">
              {(dash.activities ?? []).slice(0, 5).map((a: Row) => (
                <div key={a.id} className="actrow">
                  <span className="oi" style={{ background: a.isAgent ? "#6b3fa0" : "#0066ff" }}>{a.isAgent ? <img className="oiimg" src="/icons/nuraxo-circle-48.png" alt="Nuraxo agent" width={26} height={26} /> : "👤"}</span>
                  <div style={{ flex: 1 }}>
                    <b>{a.actorName}</b> {a.isAgent && <span className="pill purple">Agent</span>}
                    <div>{a.text}</div>
                    <div className="mut small">{a.relatedName ?? ""} · {new Date(a.createdAt).toLocaleString()}</div>
                  </div>
                </div>
              ))}
              {(dash.activities ?? []).length === 0 && <div className="mut">No activity yet.</div>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function agentDot(agent: Row, activeRunStatus?: string): string {
  const s = String(activeRunStatus ?? agent?.status ?? "idle").toLowerCase();
  if (["running", "working"].includes(s)) return "running";
  if (s === "queued") return "queued";
  if (s === "failed") return "failed";
  return "idle";
}

function Reports({ dash, toast }: { dash: Row; toast: (t: string, e?: boolean) => void }) {
  const [data, setData] = useState<Row>(null);
  const [filters, setFilters] = useState({ from: "", to: "", status: "", stage: "", priority: "" });
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (f = filters) => {
    setBusy(true);
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) params.set(k, v);
    try { setData(await api(`/api/reports?${params}`, {}, true)); }
    catch (e) { toast(errMsg(e, "Could not load report"), true); }
    finally { setBusy(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast]);
  useEffect(() => { void load({ from: "", to: "", status: "", stage: "", priority: "" }); }, [load]);
  const r = data ?? dash;
  if (!r) return <div className="card"><div className="cbody"><div className="skeleton" /><div className="skeleton" /></div></div>;
  const section = (title: string, rows: Row[], label: (x: Row) => string, value: (x: Row) => number, money = false) => {
    const max = Math.max(...rows.map(value), 1);
    return (
      <div className="card">
        <div className="chead"><h2>{title}</h2></div>
        <div className="cbody">
          {rows.length === 0 && <div className="mut">No data for these filters.</div>}
          {rows.map((row, i) => (
            <div key={i} style={{ marginBottom: 7 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <b>{label(row)}</b><span className="mut">{money ? `$${value(row).toLocaleString()}` : value(row)}</span>
              </div>
              <div className="bar"><i style={{ width: `${(value(row) / max) * 100}%` }} /></div>
            </div>
          ))}
        </div>
      </div>
    );
  };
  const k = r.kpis ?? {};
  function exportCsv() {
    const lines = ["section,label,value"];
    const add = (sec: string, rows: Row[], label: (x: Row) => string, value: (x: Row) => number) =>
      rows.forEach((row) => lines.push(`"${sec}","${String(label(row)).replace(/"/g, '""')}",${value(row)}`));
    add("Pipeline by Stage", r.pipelineByStage ?? [], (x) => x.stage, (x) => x._sum?.amount ?? 0);
    add("Leads by Status", r.leadsByStatus ?? [], (x) => x.status, (x) => x._count ?? 0);
    add("Cases by Priority", r.casesByPriority ?? [], (x) => x.priority, (x) => x._count ?? 0);
    add("Campaign Revenue", r.campaigns ?? [], (x) => x.name, (x) => x.revenue ?? 0);
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "nuraxo-report.csv"; a.click();
    URL.revokeObjectURL(url);
    toast("Report CSV downloaded.");
  }
  const sel = (key: keyof typeof filters, label: string, options: string[]) => (
    <label className="f" style={{ minWidth: 140 }}><span>{label}</span>
      <select value={filters[key]} onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}>
        <option value="">All</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
  return (
    <div>
      <div className="pagehead"><h1>Reports & Dashboards</h1><span className="sub">Live from your workspace data — filter, then Apply</span>
        <span className="spacer" />
        <button className="btn" onClick={exportCsv}>⬇ Export CSV</button>
        <button className="btn" disabled={busy} onClick={() => void load()}>{busy ? "Refreshing…" : "↻ Refresh"}</button>
      </div>
      <div className="card" style={{ marginBottom: 10 }}><div className="cbody">
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="f"><span>From date</span><input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
          <label className="f"><span>To date</span><input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
          {sel("status", "Lead status", ["New", "Working", "Qualified", "Nurturing", "Converted"])}
          {sel("stage", "Opportunity stage", ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"])}
          {sel("priority", "Case priority", ["Low", "Medium", "High", "Critical"])}
          <button className="btn primary" disabled={busy} onClick={() => void load()}>Apply filters</button>
          <button className="btn" onClick={() => { const f = { from: "", to: "", status: "", stage: "", priority: "" }; setFilters(f); void load(f); }}>Clear</button>
        </div>
      </div></div>
      <div className="grid g4" style={{ marginBottom: 10 }}>
        {[
          ["Open Pipeline", `$${Number(k.pipeline ?? 0).toLocaleString()}`],
          ["Weighted Forecast", `$${Number(k.weighted ?? 0).toLocaleString()}`],
          ["Leads (filtered)", String(k.leads ?? 0)],
          ["Cases (filtered)", String(k.cases ?? 0)],
        ].map(([label, value]) => (
          <div key={label} className="card"><div className="cbody"><div className="kpilabel">{label}</div><div className="kpi">{value}</div></div></div>
        ))}
      </div>
      <div className="grid g3">
        {section("Pipeline by Stage ($)", r.pipelineByStage ?? [], (x) => x.stage, (x) => x._sum?.amount ?? 0, true)}
        {section("Leads by Status", r.leadsByStatus ?? [], (x) => x.status, (x) => x._count ?? 0)}
        {section("Cases by Priority", r.casesByPriority ?? [], (x) => x.priority, (x) => x._count ?? 0)}
        {section("Leads by Rating", r.leadsByRating ?? [], (x) => x.rating, (x) => x._count ?? 0)}
        {section("Cases by Status", r.casesByStatus ?? [], (x) => x.status, (x) => x._count ?? 0)}
        {section("Tasks by Status", r.tasksByStatus ?? [], (x) => x.status, (x) => x._count ?? 0)}
        {section("Campaign Revenue ($)", r.campaigns ?? [], (x) => x.name, (x) => x.revenue ?? 0, true)}
        {section("Campaign Leads", r.campaigns ?? [], (x) => x.name, (x) => x.leads ?? 0)}
      </div>
    </div>
  );
}

/* ---------------- list views ---------------- */
function cellValue(row: Row, key: string): Row {
  if (key === "accountName") return row.account?.name;
  if (key === "ownerName") return row.ownerName ?? row.owner?.name;
  return row[key];
}

function EntityList(props: {
  entity: string; rows: Row[]; total: number; loading: boolean; query: string; filter: string;
  page: number; kanban: boolean; setKanban: (b: boolean) => void;
  onQuery: (q: string) => void; onFilter: (f: string) => void; onPage: (p: number) => void;
  onNew: () => void; onOpen: (row: Row) => void;
  toast: (t: string, e?: boolean) => void; pageSize: number; onPageSize: (n: number) => void;
  onRefresh: () => void;
}) {
  const cfg = ENTITIES[props.entity];
  const [localQ, setLocalQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkValue, setBulkValue] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [board, setBoard] = useState<Row[] | null>(null);
  const [dragId, setDragId] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { setLocalQ(""); setSelected(new Set()); setBulkValue(""); }, [props.entity]);
  const filterOptions = useMemo(() => {
    const f = cfg.fields.find(([k]) => k === cfg.filterField);
    return Array.isArray(f?.[2]) ? (f[2] as string[]) : [];
  }, [cfg]);
  const stages = ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"];
  const stageProb: Record<string, number> = { Discovery: 10, Qualification: 25, Proposal: 50, Negotiation: 75, "Closed Won": 100, "Closed Lost": 0 };
  const from = props.total === 0 ? 0 : (props.page - 1) * props.pageSize + 1;
  const to = Math.min(props.page * props.pageSize, props.total);
  const pages = Math.max(Math.ceil(props.total / props.pageSize), 1);
  const bulkField = cfg.filterField;
  const canBulk = props.entity !== "prompt-history";

  // Kanban loads the whole pipeline (not just the current list page).
  const loadBoard = useCallback(async () => {
    try {
      const j = await api("/api/opportunities?limit=200&page=1", {}, true);
      setBoard(j.data ?? []);
    } catch { setBoard(props.rows); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (props.kanban && props.entity === "opportunities") void loadBoard(); }, [props.kanban, props.entity, loadBoard]);

  async function moveStage(row: Row, stage: string) {
    if (row.stage === stage) return;
    setBoard((b) => (b ?? []).map((r) => (r.id === row.id ? { ...r, stage, probability: stageProb[stage] } : r)));
    try {
      await patch(`/api/opportunities/${row.id}`, { stage, probability: stageProb[stage] });
      props.toast(`${row.code ?? row.name} moved to ${stage} ✓ saved.`);
      props.onRefresh();
    } catch (e) {
      props.toast(errMsg(e, "Could not move opportunity"), true);
      void loadBoard();
    }
  }

  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  async function bulkUpdate() {
    if (!bulkField || !bulkValue || selected.size === 0) return;
    setBulkBusy(true);
    try {
      const json = await post("/api/bulk", { resource: props.entity, ids: Array.from(selected), action: "update", fields: { [bulkField]: bulkValue } });
      props.toast(`Updated ${json.updated} ${cfg.label.toLowerCase()} to ${bulkValue} ✓ verified.`);
      setSelected(new Set()); setBulkValue("");
      props.onRefresh();
    } catch (e) { props.toast(errMsg(e, "Bulk update failed"), true); }
    finally { setBulkBusy(false); }
  }
  async function bulkDelete() {
    if (selected.size === 0) return;
    if (!confirm(`Request deletion of ${selected.size} ${cfg.label.toLowerCase()}? Deletes are sensitive: nothing is deleted until each request is approved in the Approvals inbox.`)) return;
    setBulkBusy(true);
    try {
      const json = await post("/api/bulk", { resource: props.entity, ids: Array.from(selected), action: "delete" });
      props.toast(`${json.approvalRequests} delete approval request(s) created — approve them in the Approvals inbox to execute.`);
      setSelected(new Set());
      props.onRefresh();
    } catch (e) { props.toast(errMsg(e, "Bulk delete request failed"), true); }
    finally { setBulkBusy(false); }
  }
  async function exportCsv() {
    try {
      const params = new URLSearchParams({ limit: "500", page: "1" });
      if (props.query) params.set("q", props.query);
      if (props.filter && cfg.filterField) params.set(cfg.filterField, props.filter);
      const j = await api(`/api/${props.entity}?${params}`, {}, true);
      const rows: Row[] = j.data ?? [];
      const esc = (v: Row) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const lines = [cfg.columns.map(([, label]) => esc(label)).join(","),
        ...rows.map((row) => cfg.columns.map(([k]) => esc(fmt(k, cellValue(row, k)))).join(","))];
      const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
      const a = document.createElement("a");
      a.href = url; a.download = `${props.entity}.csv`; a.click();
      URL.revokeObjectURL(url);
      props.toast(`Exported ${rows.length} ${cfg.label.toLowerCase()} to CSV.`);
    } catch (e) { props.toast(errMsg(e, "Export failed"), true); }
  }

  return (
    <div>
      <div className="card listhead">
        <span className="oi lg" style={{ background: cfg.color }}>{cfg.icon}</span>
        <div>
          <div className="hl-type">{cfg.label}</div>
          <button className="listviewname" title="List view">Recently Viewed <span className="appcaret">▾</span></button>
          <div className="listmeta">{props.total} item{props.total === 1 ? "" : "s"}{selected.size ? ` · ${selected.size} selected` : ""} · Updated just now</div>
        </div>
        <span className="spacer" />
        <button className="btn" onClick={props.onRefresh} title="Reload this list from the database">↻ Refresh</button>
        <button className="btn" onClick={() => void exportCsv()} title="Download the filtered records as CSV">⬇ Export CSV</button>
        {props.entity === "opportunities" && (
          <button className="btn" onClick={() => props.setKanban(!props.kanban)}>{props.kanban ? "List View" : "Kanban"}</button>
        )}
        {cfg.fields.length > 0 && <button className="btn primary" onClick={props.onNew}>New</button>}
      </div>
      <div className="toolbar">
        <input
          placeholder={`Search ${cfg.label.toLowerCase()}…`}
          value={localQ}
          aria-label={`Search ${cfg.label}`}
          onChange={(e) => {
            setLocalQ(e.target.value);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => props.onQuery(e.target.value), 250);
          }}
        />
        {localQ && <button className="btn sm" onClick={() => { setLocalQ(""); props.onQuery(""); }}>Clear search</button>}
        {cfg.filterField && filterOptions.length > 0 && (
          <select value={props.filter} onChange={(e) => props.onFilter(e.target.value)} aria-label={`Filter by ${cfg.filterField}`}>
            <option value="">All {cfg.filterField}</option>
            {filterOptions.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
        {props.filter && <button className="btn sm" onClick={() => props.onFilter("")}>Clear filter</button>}
      </div>

      {canBulk && selected.size > 0 && (
        <div className="card" style={{ marginBottom: 8 }}><div className="cbody" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <b>{selected.size} selected</b>
          {bulkField && filterOptions.length > 0 && (
            <>
              <select value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} aria-label={`Bulk set ${bulkField}`}
                style={{ border: "1px solid var(--line)", borderRadius: 7, padding: "7px 10px" }}>
                <option value="">Set {bulkField} to…</option>
                {filterOptions.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              <button className="btn primary sm" disabled={!bulkValue || bulkBusy}
                title={bulkValue ? "Apply to all selected records" : `Choose a ${bulkField} value first`}
                onClick={() => void bulkUpdate()}>Apply to selected</button>
            </>
          )}
          <button className="btn danger sm" disabled={bulkBusy} onClick={() => void bulkDelete()}>
            Request delete (approval)
          </button>
          <button className="btn sm" onClick={() => setSelected(new Set())}>Clear selection</button>
        </div></div>
      )}

      {props.kanban && props.entity === "opportunities" ? (
        <div>
          <div className="mut small" style={{ marginBottom: 8 }}>Drag a card to another stage, or use ◀ ▶ — the new stage is saved to the database immediately.</div>
          <div className="kanban">
            {stages.map((stage, si) => (
              <div key={stage} className="kcol"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const row = (board ?? []).find((r) => r.id === dragId);
                  if (row) void moveStage(row, stage);
                  setDragId("");
                }}>
                <h3>{stage} <span className="mut small">({(board ?? []).filter((r) => r.stage === stage).length})</span></h3>
                {board === null && <div className="skeleton" />}
                {(board ?? []).filter((r) => r.stage === stage).map((r) => (
                  <div key={r.id} className="kcard" draggable
                    onDragStart={() => setDragId(r.id)} onDragEnd={() => setDragId("")}>
                    <button className="rec" onClick={() => props.onOpen(r)}>{r.name}</button>
                    <div className="mut small">{r.account?.name} · {r.code}</div>
                    <b>${Number(r.amount).toLocaleString()}</b> <span className="mut small">{r.probability}%</span>
                    <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                      <button className="btn sm" disabled={si === 0} title={si === 0 ? "Already in the first stage" : `Move to ${stages[si - 1]}`}
                        onClick={() => void moveStage(r, stages[si - 1])}>◀</button>
                      <button className="btn sm" disabled={si === stages.length - 1} title={si === stages.length - 1 ? "Already in the last stage" : `Move to ${stages[si + 1]}`}
                        onClick={() => void moveStage(r, stages[si + 1])}>▶</button>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  {canBulk && (
                    <th>
                      <input type="checkbox" aria-label="Select all rows on this page"
                        checked={props.rows.length > 0 && props.rows.every((r) => selected.has(r.id))}
                        onChange={(e) => setSelected(e.target.checked ? new Set(props.rows.map((r) => r.id)) : new Set())} />
                    </th>
                  )}
                  {cfg.columns.map(([k, label]) => <th key={k}>{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {props.rows.map((row) => (
                  <tr key={row.id} className="row" onClick={() => props.onOpen(row)}>
                    {canBulk && (
                      <td onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${row.code ?? row.name ?? row.subject ?? "record"}`}
                          checked={selected.has(row.id)} onChange={() => toggleRow(row.id)} />
                      </td>
                    )}
                    {cfg.columns.map(([k], i) => {
                      const v = cellValue(row, k);
                      return (
                        <td key={k}>
                          {i === 0 ? (
                            <span className="rec">{fmt(k, v)}{row.code ? <span className="mut small" style={{ fontWeight: 500 }}> · {row.code}</span> : null}</span>
                          ) : isPill(k) && v ? (
                            <span className={pillClass(String(v))}>{String(v)}</span>
                          ) : (
                            fmt(k, v)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {props.loading && <div className="cbody"><div className="skeleton" /><div className="skeleton" /></div>}
            {!props.loading && props.rows.length === 0 && (
              <div className="empty">No records match.{cfg.fields.length > 0 ? ` Create the first ${cfg.singular.toLowerCase()} with the New button.` : ""}</div>
            )}
          </div>
          <div className="pager">
            <span className="mut small">{from}–{to} of {props.total}</span>
            <label className="mut small">Rows per page{" "}
              <select value={props.pageSize} onChange={(e) => props.onPageSize(Number(e.target.value))} aria-label="Rows per page">
                {[6, 12, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <span className="spacer" />
            <button className="btn sm" disabled={props.page <= 1 || props.loading} title={props.page <= 1 ? "Already on the first page" : "First page"} onClick={() => props.onPage(1)}>⏮ First</button>
            <button className="btn sm" disabled={props.page <= 1 || props.loading} title={props.page <= 1 ? "Already on the first page" : "Previous page"} onClick={() => props.onPage(props.page - 1)}>← Prev</button>
            <span className="mut small">Page {props.page} of {pages}</span>
            <button className="btn sm" disabled={props.page >= pages || props.loading} title={props.page >= pages ? "Already on the last page" : "Next page"} onClick={() => props.onPage(props.page + 1)}>Next →</button>
            <button className="btn sm" disabled={props.page >= pages || props.loading} title={props.page >= pages ? "Already on the last page" : "Last page"} onClick={() => props.onPage(pages)}>Last ⏭</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- record drawer ---------------- */
function RecordDrawer({ record, onClose, onEdit, onDelete, toast, userName, onChanged, onRecord }: {
  record: Row; onClose: () => void; onEdit: () => void; onDelete: () => void;
  toast: (t: string, e?: boolean) => void; userName: string;
  onChanged: () => void; onRecord: (r: Row) => void;
}) {
  const cfg = ENTITIES[record.entity];
  const [tab, setTab] = useState<"details" | "activity" | "related">("details");
  const [timeline, setTimeline] = useState<Row>(null);
  const [post, setPost] = useState("");
  const [taskSubject, setTaskSubject] = useState("");
  const [members, setMembers] = useState<Row[] | null>(null);
  const [member, setMember] = useState({ name: "", email: "", status: "Member" });
  const [busy, setBusy] = useState("");
  const recordName = record.name ?? record.subject ?? record.title ?? record.code ?? "";
  const skip = new Set(["id", "entity", "ownerId", "accountId", "contactId", "convertedAccountId", "convertedContactId"]);
  const entries = Object.entries(record).filter(([k, v]) => !skip.has(k) && !k.startsWith("ai") && v !== null && v !== undefined && typeof v !== "object");

  const loadTimeline = useCallback(() => {
    void api(`/api/chatter?type=${encodeURIComponent(record.entity)}&id=${encodeURIComponent(record.id)}&name=${encodeURIComponent(recordName)}`, {}, true)
      .then(setTimeline).catch(() => setTimeline({ data: [], tasks: [], audit: [] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record.entity, record.id]);
  useEffect(() => { if (tab !== "details") loadTimeline(); }, [tab, loadTimeline]);

  const loadMembers = useCallback(() => {
    if (record.entity !== "campaigns") return;
    void api(`/api/campaign-members?campaignId=${encodeURIComponent(record.id)}`, {}, true)
      .then((j) => setMembers(j.data ?? [])).catch(() => setMembers([]));
  }, [record.entity, record.id]);
  useEffect(() => { if (tab === "related") loadMembers(); }, [tab, loadMembers]);

  // Knowledge: opening an article counts a view (once per drawer open).
  const viewedRef = useRef("");
  useEffect(() => {
    if (record.entity === "knowledge" && viewedRef.current !== record.id) {
      viewedRef.current = record.id;
      void patch(`/api/knowledge/${record.id}`, { views: Number(record.views ?? 0) + 1 })
        .then((j) => onRecord({ ...record, views: j.data?.views ?? Number(record.views ?? 0) + 1 }))
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record.id]);

  async function quickPatch(fields: Row, label: string) {
    setBusy(label);
    try {
      const json = await patch(`/api/${record.entity}/${record.id}`, fields);
      onRecord({ entity: record.entity, ...(json.data ?? { ...record, ...fields }) });
      toast(`${label} ✓ saved.`);
      onChanged();
    } catch (e) { toast(errMsg(e, "Update failed"), true); }
    finally { setBusy(""); }
  }
  async function submitPost() {
    if (!post.trim()) return;
    setBusy("post");
    try {
      await post2("/api/chatter", {
        type: record.entity, id: record.id, name: recordName, body: post.trim(),
        kind: record.entity === "cases" ? "comment" : "chatter",
      });
      setPost("");
      toast(record.entity === "cases" ? "Case comment posted ✓" : "Chatter post saved ✓");
      loadTimeline();
    } catch (e) { toast(errMsg(e, "Could not post"), true); }
    finally { setBusy(""); }
  }
  async function addTask() {
    if (!taskSubject.trim()) return;
    setBusy("task");
    try {
      const json = await post2("/api/tasks", {
        subject: taskSubject.trim(), status: "Not Started", priority: "Medium",
        relatedType: record.entity, relatedId: record.id, relatedName: recordName,
      });
      setTaskSubject("");
      toast(`Task ${json.data?.code ?? ""} created for this record ✓`);
      loadTimeline(); onChanged();
    } catch (e) { toast(errMsg(e, "Could not create task"), true); }
    finally { setBusy(""); }
  }
  async function completeTask(t: Row) {
    try {
      await patch(`/api/tasks/${t.id}`, { status: "Completed" });
      toast(`Task completed: ${t.subject}`);
      loadTimeline(); onChanged();
    } catch (e) { toast(errMsg(e, "Could not complete task"), true); }
  }
  async function convertLead(withOpp: boolean) {
    if (!confirm(`Convert ${record.code ?? recordName} into an Account + Contact${withOpp ? " + Opportunity" : ""}?`)) return;
    setBusy("convert");
    try {
      const json = await post2("/api/lead-convert", { id: record.id, createOpportunity: withOpp });
      onRecord({ entity: "leads", ...json.data });
      toast(`Converted ✓ Account ${json.account?.code}, Contact ${json.contact?.code}${json.opportunity ? `, Opportunity ${json.opportunity.code}` : ""}.`);
      onChanged();
    } catch (e) { toast(errMsg(e, "Conversion failed"), true); }
    finally { setBusy(""); }
  }
  async function addMember() {
    if (!member.name.trim()) return;
    setBusy("member");
    try {
      await post2("/api/campaign-members", { campaignId: record.id, ...member });
      setMember({ name: "", email: "", status: "Member" });
      toast("Campaign member added ✓");
      loadMembers(); onChanged();
    } catch (e) { toast(errMsg(e, "Could not add member"), true); }
    finally { setBusy(""); }
  }
  async function removeMember(m: Row) {
    if (!confirm(`Remove ${m.name} from this campaign?`)) return;
    try {
      await post2("/api/campaign-members", { campaignId: record.id, action: "remove", activityId: m.activityId });
      toast("Campaign member removed.");
      loadMembers(); onChanged();
    } catch (e) { toast(errMsg(e, "Could not remove member"), true); }
  }
  async function voteHelpful() {
    const next = Math.min(Number(record.helpful ?? 0) + 1, 100);
    await quickPatch({ helpful: next }, "Thanks — marked helpful");
  }

  const quickActions: { label: string; run: () => void; disabled?: boolean; title?: string }[] = [];
  if (record.entity === "leads" && record.status !== "Converted") {
    quickActions.push({ label: "Convert Lead", run: () => void convertLead(false) });
    quickActions.push({ label: "Convert + Opportunity", run: () => void convertLead(true) });
    if (record.status === "New") quickActions.push({ label: "Start Working", run: () => void quickPatch({ status: "Working" }, "Lead status → Working") });
    if (record.status !== "Qualified") quickActions.push({ label: "Mark Qualified", run: () => void quickPatch({ status: "Qualified" }, "Lead status → Qualified") });
  }
  if (record.entity === "cases") {
    if (record.status !== "Closed") quickActions.push({ label: "Close Case", run: () => void quickPatch({ status: "Closed" }, "Case closed") });
    else quickActions.push({ label: "Reopen Case", run: () => void quickPatch({ status: "Working" }, "Case reopened") });
    if (record.status !== "Escalated" && record.status !== "Closed") quickActions.push({ label: "Escalate", run: () => void quickPatch({ status: "Escalated", priority: "Critical" }, "Case escalated") });
  }
  if (record.entity === "tasks" && record.status !== "Completed") {
    quickActions.push({ label: "✓ Complete Task", run: () => void quickPatch({ status: "Completed" }, "Task completed") });
  }
  if (record.entity === "opportunities" && !["Closed Won", "Closed Lost"].includes(record.stage)) {
    quickActions.push({ label: "Close Won", run: () => void quickPatch({ stage: "Closed Won", probability: 100 }, "Opportunity Closed Won") });
    quickActions.push({ label: "Close Lost", run: () => void quickPatch({ stage: "Closed Lost", probability: 0 }, "Opportunity Closed Lost") });
  }
  if ((record.entity === "campaigns" || record.entity === "journeys") && record.status !== "Active") {
    quickActions.push({ label: "Activate", run: () => void quickPatch({ status: "Active" }, `${cfg?.singular} activated`) });
  }
  if (record.entity === "journeys" && record.status === "Active") {
    quickActions.push({ label: "Pause Journey", run: () => void quickPatch({ status: "Paused" }, "Journey paused") });
  }
  if (record.entity === "campaigns" && record.status === "Active") {
    quickActions.push({ label: "Complete Campaign", run: () => void quickPatch({ status: "Completed" }, "Campaign completed") });
  }
  if (record.entity === "knowledge") {
    quickActions.push({ label: "👍 Helpful", run: () => void voteHelpful() });
  }
  if (record.entity === "prompt-history") {
    quickActions.push({
      label: "Copy prompt",
      run: () => { void navigator.clipboard?.writeText(String(record.prompt ?? "")).then(() => toast("Prompt copied — paste it in AI Command to rerun.")); },
    });
  }

  const PATHS: Record<string, [string, string[]]> = {
    leads: ["status", ["New", "Working", "Qualified", "Nurturing", "Converted"]],
    opportunities: ["stage", ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"]],
    cases: ["status", ["New", "Working", "Escalated", "Closed"]],
    tasks: ["status", ["Not Started", "In Progress", "Completed"]],
    campaigns: ["status", ["Draft", "Planned", "Active", "Completed"]],
    journeys: ["status", ["Draft", "Active", "Paused"]],
  };
  const pathCfg = PATHS[record.entity];
  const pathIdx = pathCfg ? pathCfg[1].indexOf(String(record[pathCfg[0]] ?? "")) : -1;
  const hlKeys = ["code", "status", "stage", "company", "amount", "priority", "rating", "email", "phone", "ownerName", "closeDate", "type"]
    .filter((k) => record[k] !== null && record[k] !== undefined && record[k] !== "")
    .slice(0, 5);

  return (
    <>
      <div className="drawerback" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Record details">
        <div className="highlights">
          <div style={{ display: "flex", gap: 9, alignItems: "flex-start" }}>
            <span className="oi lg" style={{ background: cfg?.color ?? "#0176d3" }}>{cfg?.icon ?? "•"}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="hl-type">{cfg?.singular}</div>
              <div className="hl-name">{recordName}</div>
            </div>
            {cfg?.fields.length ? <button className="btn sm" onClick={onEdit}>Edit</button> : null}
            {record.entity !== "prompt-history" && <button className="btn sm danger" onClick={onDelete}>Delete</button>}
            <button className="btn sm" onClick={onClose} aria-label="Close">✕</button>
          </div>
          {hlKeys.length > 0 && (
            <div className="hl-fields">
              {hlKeys.map((k) => (
                <div key={k} className="hl-field">
                  <span>{k.replace(/([A-Z])/g, " $1")}</span>
                  <b>{isPill(k) ? <span className={pillClass(String(record[k]))}>{String(record[k])}</span> : fmt(k, record[k])}</b>
                </div>
              ))}
              {record.account?.name && <div className="hl-field"><span>Account</span><b>{record.account.name}</b></div>}
              {record.owner?.name && <div className="hl-field"><span>Owner</span><b>{record.owner.name}</b></div>}
            </div>
          )}
          {pathCfg && pathIdx >= 0 && (
            <div className="path" role="list" aria-label="Record path">
              {pathCfg[1].map((step, i) => (
                <button key={step} type="button"
                  className={`pathstep${i < pathIdx ? " complete" : i === pathIdx ? " current" : ""}`}
                  title={i === pathIdx ? `Current: ${step}` : `Move to ${step}`}
                  disabled={busy !== ""}
                  onClick={() => { if (i !== pathIdx) void quickPatch({ [pathCfg[0]]: step }, `${cfg?.singular} ${pathCfg[0]} → ${step}`); }}>
                  {i < pathIdx ? "✓ " : ""}{step}
                </button>
              ))}
            </div>
          )}
        </div>
        {quickActions.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "10px 14px 0" }}>
            {quickActions.map((a) => (
              <button key={a.label} className="btn sm primary" disabled={busy !== "" || a.disabled} title={a.title} onClick={a.run}>{a.label}</button>
            ))}
          </div>
        )}
        <div className="drawertabs">
          <button className={tab === "details" ? "active" : ""} onClick={() => setTab("details")}>Details</button>
          <button className={tab === "activity" ? "active" : ""} onClick={() => setTab("activity")}>
            {record.entity === "cases" ? "Feed" : "Activity"}
          </button>
          <button className={tab === "related" ? "active" : ""} onClick={() => setTab("related")}>
            {record.entity === "campaigns" ? "Related" : "Related"}
          </button>
        </div>
        <div className="drawerbody">
          {tab === "details" && (
            <>
            {(record.aiLeadScore !== undefined || record.aiWinProbability !== undefined || record.aiChurnRisk !== undefined || record.aiPriority !== undefined) && (
              <div className="card" style={{ marginBottom: 10 }}>
                <div className="chead"><h2>✦ AI Insights <span className="pill green">pre-trained models</span></h2></div>
                <div className="cbody">
                  <div className="formgrid">
                    {record.aiLeadScore !== undefined && <div><div className="kpilabel">AI Lead Score</div><div><b>{record.aiLeadScore}/100</b> · Grade {record.aiGrade}</div></div>}
                    {record.aiWinProbability !== undefined && <div><div className="kpilabel">AI Win Probability</div><div><b>{record.aiWinProbability}%</b> · Expected value {fmt("amount", record.aiExpectedValue)}</div></div>}
                    {record.aiChurnRisk !== undefined && <div><div className="kpilabel">AI Churn Risk</div><div><b>{record.aiChurnRisk}%</b> · {record.aiRiskBand} risk</div></div>}
                    {record.aiPriority !== undefined && <div><div className="kpilabel">AI Priority / Sentiment</div><div><b>{record.aiPriority}</b> · {record.aiSentiment}</div></div>}
                    {record.aiNextAction && <div className="wide"><div className="kpilabel">Next Best Action</div><div>{record.aiNextAction}</div></div>}
                  </div>
                </div>
              </div>
            )}
            <div className="formgrid">
              {entries.map(([k, v]) => (
                <div key={k} className={String(v).length > 60 ? "wide" : ""}>
                  <div className="kpilabel">{k.replace(/([A-Z])/g, " $1")}</div>
                  <div>{isPill(k) ? <span className={pillClass(String(v))}>{String(v)}</span> : fmt(k, v)}</div>
                </div>
              ))}
              {record.account?.name && <div><div className="kpilabel">Account</div><div>{record.account.name}</div></div>}
              {record.contact?.name && <div><div className="kpilabel">Contact</div><div>{record.contact.name}</div></div>}
              {record.owner?.name && <div><div className="kpilabel">Owner</div><div>{record.owner.name}</div></div>}
              {record._count && (
                <div className="wide">
                  <div className="kpilabel">Related records</div>
                  <div>{Object.entries(record._count).map(([k, v]) => `${v} ${k}`).join(" · ")}</div>
                </div>
              )}
              {Array.isArray(record.steps) && record.steps.length > 0 && (
                <div className="wide">
                  <div className="kpilabel">Journey Steps</div>
                  <div className="flowsteps">
                    {record.steps.map((s: Row, i: number) => (
                      <span key={s.id ?? i} style={{ display: "contents" }}>
                        {i > 0 && <span className="farrow">→</span>}
                        <span className="fnode"><span className="pill">{s.type}</span><br /><b>{s.label}</b></span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
            </>
          )}
          {tab === "activity" && (
            <div>
              <label className="f">
                <span>{record.entity === "cases" ? `Add a case comment as ${userName}` : `Post to Chatter as ${userName}`}</span>
                <textarea rows={3} value={post} placeholder={record.entity === "cases" ? "Update for the customer / team…" : "Share an update on this record…"}
                  onChange={(e) => setPost(e.target.value)} />
              </label>
              <button className="btn primary sm" disabled={!post.trim() || busy === "post"}
                title={post.trim() ? "Save this post to the record timeline" : "Write something first"}
                onClick={() => void submitPost()}>
                {busy === "post" ? "Posting…" : record.entity === "cases" ? "Post comment" : "Post to Chatter"}
              </button>
              <div style={{ marginTop: 10 }}>
                {timeline === null && <><div className="skeleton" /><div className="skeleton" /></>}
                {timeline !== null && (timeline.data ?? []).length === 0 && (timeline.audit ?? []).length === 0 &&
                  <div className="mut">No activity recorded for this record yet — post the first update above.</div>}
                {(timeline?.data ?? []).map((a: Row) => (
                  <div key={a.id} className="actrow">
                    <span className="oi" style={{ background: a.isAgent ? "#6b3fa0" : "#0066ff" }}>{a.isAgent ? <img className="oiimg" src="/icons/nuraxo-circle-48.png" alt="Nuraxo agent" width={26} height={26} /> : "👤"}</span>
                    <div style={{ flex: 1 }}>
                      <b>{a.actorName}</b> {a.isAgent && <span className="pill purple">Agent</span>}
                      <div>{a.text}</div>
                      <div className="mut small">{new Date(a.createdAt).toLocaleString()}</div>
                    </div>
                  </div>
                ))}
                {(timeline?.audit ?? []).map((a: Row) => (
                  <div key={a.id} className="actrow">
                    <span className="oi" style={{ background: "#444" }}>🕘</span>
                    <div style={{ flex: 1 }}>
                      <b>{a.actorName}</b>
                      <div>{a.action}</div>
                      <div className="mut small">Audit · {new Date(a.createdAt).toLocaleString()}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {tab === "related" && (
            <div>
              {record.entity === "campaigns" && (
                <div style={{ marginBottom: 10 }}>
                  <div className="kpilabel">Campaign members {members ? `(${members.length})` : ""}</div>
                  {members === null && <div className="skeleton" />}
                  {members !== null && members.length === 0 && <div className="mut" style={{ margin: "8px 0" }}>No members yet — add the first below.</div>}
                  {(members ?? []).map((m) => (
                    <div key={m.activityId} className="taskrow">
                      <span className="oi" style={{ background: "#ba0517" }}>📣</span>
                      <div style={{ flex: 1 }}><b>{m.name}</b><div className="mut small">{m.email || "no email"} · {m.status}</div></div>
                      <button className="btn sm danger" onClick={() => void removeMember(m)}>Remove</button>
                    </div>
                  ))}
                  <div className="formgrid" style={{ marginTop: 6 }}>
                    <label className="f"><span>Member name</span><input value={member.name} onChange={(e) => setMember({ ...member, name: e.target.value })} /></label>
                    <label className="f"><span>Email</span><input type="email" value={member.email} onChange={(e) => setMember({ ...member, email: e.target.value })} /></label>
                    <label className="f"><span>Status</span>
                      <select value={member.status} onChange={(e) => setMember({ ...member, status: e.target.value })}>
                        {["Member", "Sent", "Responded", "Converted"].map((o) => <option key={o}>{o}</option>)}
                      </select>
                    </label>
                  </div>
                  <button className="btn primary sm" disabled={!member.name.trim() || busy === "member"}
                    title={member.name.trim() ? "Add this member" : "Enter a member name first"}
                    onClick={() => void addMember()}>Add member</button>
                </div>
              )}
              <div className="kpilabel">Tasks on this record</div>
              {timeline === null && <div className="skeleton" />}
              {timeline !== null && (timeline.tasks ?? []).length === 0 && <div className="mut" style={{ margin: "8px 0" }}>No tasks yet.</div>}
              {(timeline?.tasks ?? []).map((t: Row) => (
                <div key={t.id} className="taskrow">
                  <span className="oi" style={{ background: "#4bc076" }}>✅</span>
                  <div style={{ flex: 1 }}>
                    <b>{t.subject}</b>
                    <div className="mut small">{t.code} · {t.status}{t.dueDate ? ` · due ${fmt("dueDate", t.dueDate)}` : ""}</div>
                  </div>
                  {t.status !== "Completed"
                    ? <button className="btn sm" onClick={() => void completeTask(t)}>✓ Done</button>
                    : <span className="pill green">Completed</span>}
                </div>
              ))}
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <input style={{ flex: 1, minWidth: 200, border: "1px solid var(--line)", borderRadius: 7, padding: "7px 10px" }}
                  placeholder="New task for this record…" value={taskSubject} aria-label="New task subject"
                  onChange={(e) => setTaskSubject(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void addTask(); }} />
                <button className="btn primary sm" disabled={!taskSubject.trim() || busy === "task"}
                  title={taskSubject.trim() ? "Create this task" : "Type a task subject first"}
                  onClick={() => void addTask()}>Add task</button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}


/* ---------------- AI Models (pre-trained model modules) ---------------- */
function AiModelsView({ toast }: { toast: (t: string, e?: boolean) => void }) {
  const [models, setModels] = useState<Row[] | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [outputs, setOutputs] = useState<Record<string, Row>>({});
  const [busy, setBusy] = useState("");
  useEffect(() => {
    void api("/api/models", {}, true)
      .then((j) => {
        setModels(j.data ?? []);
        const seed: Record<string, string> = {};
        for (const m of j.data ?? []) seed[m.id] = m.example ?? "";
        setInputs(seed);
      })
      .catch((e) => { setModels([]); toast(errMsg(e, "Could not load AI models"), true); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function runModel(m: Row) {
    setBusy(m.id);
    try {
      const json = await post("/api/models", { model: m.id, input: inputs[m.id] ?? m.example });
      setOutputs((o) => ({ ...o, [m.id]: json }));
    } catch (e) { toast(errMsg(e, `${m.name} failed`), true); }
    finally { setBusy(""); }
  }
  async function runAll() {
    for (const m of models ?? []) await runModel(m);
    toast(`Ran all ${(models ?? []).length} pre-trained models ✓`);
  }
  return (
    <div>
      <div className="pagehead">
        <div>
          <h1>AI Models</h1>
          <div className="sub">12 pre-trained model modules powering the chat/call agents and CRM intelligence. They run in-process with baked-in pretrained weights — no external calls, works offline. Try each one live below.</div>
        </div>
        <span className="spacer" />
        <span className="pill green">{models === null ? "Loading…" : `${models.length} models active`}</span>
        <button className="btn primary" disabled={!models?.length || busy !== ""} onClick={() => void runAll()}>Run all models</button>
      </div>
      {models === null && <><div className="skeleton" /><div className="skeleton" /></>}
      <div className="modelgrid">
        {(models ?? []).map((m) => {
          const out = outputs[m.id];
          return (
            <div key={m.id} className="card modelcard">
              <div className="chead">
                <img className="inlineicon" src="/icons/nuraxo-circle-48.png" alt="" width={20} height={20} />
                <h2>{m.name}</h2>
                <span className="pill">v{m.version}</span>
                <span className="pill green">Active</span>
              </div>
              <div className="cbody">
                <div className="mut small">{m.kind}</div>
                <p style={{ margin: "4px 0" }}>{m.purpose}</p>
                <div className="small"><b>Input:</b> {m.input} · <b>Output:</b> {m.output}</div>
                <div className="small mut"><b>Used in:</b> {m.usedIn}</div>
                <label className="f" style={{ marginTop: 8 }}>
                  <span>Live test input</span>
                  <textarea rows={3} value={inputs[m.id] ?? ""} aria-label={`${m.name} test input`}
                    onChange={(e) => setInputs((v) => ({ ...v, [m.id]: e.target.value }))} />
                </label>
                <button className="btn primary sm" disabled={busy !== ""} onClick={() => void runModel(m)}>
                  {busy === m.id ? "Running…" : `Run ${m.name}`}
                </button>
                {out && (
                  <div className="modelout">
                    <div className="small mut">Output · {out.latencyMs} ms</div>
                    <pre>{JSON.stringify(out.output, null, 2)}</pre>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EditModal({ entity, initial, onClose, onSave }: { entity: string; initial: Row; onClose: () => void; onSave: (v: Row) => void }) {
  const cfg = ENTITIES[entity];
  const [relOptions, setRelOptions] = useState<Record<string, Row[]>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    for (const [, , type] of cfg.fields) {
      if (typeof type === "string" && type.startsWith("relation:")) {
        const rel = type.split(":")[1];
        void api(`/api/${rel}?limit=100&page=1`, {}, true)
          .then((j) => setRelOptions((o) => ({ ...o, [rel]: j.data ?? [] })))
          .catch(() => undefined);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity]);
  const [values, setValues] = useState<Row>(() => {
    const v: Row = {};
    for (const [k, , type] of cfg.fields) {
      const raw = initial[k];
      v[k] = raw === null || raw === undefined ? (Array.isArray(type) ? type[0] : "") : /Date$/.test(k) ? String(raw).slice(0, 10) : raw;
      if (typeof type === "string" && type.startsWith("relation:") && !v[k]) v[k] = "";
    }
    return v;
  });
  return (
    <div className="modalback" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          setSaving(true);
          const cleaned: Row = { ...values };
          for (const [k, , type] of cfg.fields) {
            if (typeof type === "string" && type.startsWith("relation:") && !cleaned[k]) cleaned[k] = null;
          }
          onSave(cleaned);
        }}>
        <div className="chead">
          <h2>{initial.id ? `Edit ${cfg.singular}` : `New ${cfg.singular}`}</h2>
          <span className="spacer" />
          <button type="button" className="btn sm" onClick={onClose}>✕</button>
        </div>
        <div className="cbody">
          <div className="formgrid">
            {cfg.fields.map(([key, label, type]) => (
              <label key={key} className={`f${type === "textarea" ? " wide" : ""}`}>
                <span>{label}</span>
                {typeof type === "string" && type.startsWith("relation:") ? (
                  <select value={values[key] ?? ""} onChange={(e) => setValues({ ...values, [key]: e.target.value })}>
                    <option value="">— None —</option>
                    {(relOptions[type.split(":")[1]] ?? []).map((o) => (
                      <option key={o.id} value={o.id}>{o.name ?? o.subject ?? o.title}{o.code ? ` (${o.code})` : ""}</option>
                    ))}
                  </select>
                ) : Array.isArray(type) ? (
                  <select value={values[key] ?? type[0]} onChange={(e) => setValues({ ...values, [key]: e.target.value })}>
                    {type.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : type === "textarea" ? (
                  <textarea rows={5} value={values[key] ?? ""} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
                ) : (
                  <input
                    type={type === "number" ? "number" : type === "date" ? "date" : "text"}
                    value={values[key] ?? ""}
                    required={key === "name" || key === "subject" || key === "title" || key === "company"}
                    onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                  />
                )}
              </label>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
          </div>
        </div>
      </form>
    </div>
  );
}

/* ---------------- AI Command Center ---------------- */
const COMMAND_EXAMPLES = [
  "Qualify hot leads",
  "Triage urgent cases",
  "Forecast the pipeline",
  "Create lead Sara Ali at Ali Textiles",
  "Move OP-4001 to Negotiation",
  "Convert lead LD-1009",
  "Create automation to welcome new leads",
  "Delegate campaign report to Campaign Agent",
  "Train Nuraxo Sales Agent: always call hot leads the same day",
  "Delete lead LD-1010",
];

function brainLabel(result: Row): string {
  const brain = String(result?.brain ?? "");
  const lower = brain.toLowerCase();
  if (lower.includes("gemini") || lower.includes("llm") || lower.includes("pretrained")) {
    return `Pretrained LLM brain (${brain})`;
  }
  if (brain) return "Deterministic mode";
  return geminiKey() ? "Gemini key connected" : "Deterministic mode";
}
const fmtLimit = (n?: number) => (n === undefined ? "—" : n >= 999 ? "Unlimited" : String(n));

function GeminiKeyPanel({ toast }: { toast: (t: string, e?: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => { setSaved(Boolean(geminiKey())); }, []);
  return (
    <div style={{ marginTop: 8 }}>
      <button className="btn sm" onClick={() => setOpen((o) => !o)}>
        {open ? "Hide" : "Optional Gemini brain"} {saved && <span className="pill green">key saved in this browser</span>}
      </button>
      {open && (
        <div style={{ marginTop: 6 }}>
          <p className="mut small" style={{ marginTop: 0 }}>
            Paste your own Google AI Studio key to give commands and agents a pretrained LLM brain.
            The key is stored only in this browser (localStorage) and sent as a header with your requests — never saved to the database.
            Without a key, Nuraxo runs in deterministic mode.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              type="password" value={key} placeholder="Gemini API key" aria-label="Gemini API key"
              style={{ flex: 1, minWidth: 240, border: "1px solid var(--line)", borderRadius: 7, padding: "7px 10px" }}
              onChange={(e) => setKey(e.target.value)}
            />
            <button className="btn primary sm" onClick={() => {
              const v = key.trim();
              if (v) localStorage.setItem("nuraxo_gemini_key", v); else localStorage.removeItem("nuraxo_gemini_key");
              localStorage.removeItem("nuraxo-gemini-key");
              setSaved(Boolean(v)); setKey("");
              toast(v ? "Gemini key saved in this browser only." : "Gemini key cleared — deterministic mode.");
            }}>Save key</button>
            <button className="btn sm" onClick={() => {
              localStorage.removeItem("nuraxo_gemini_key"); localStorage.removeItem("nuraxo-gemini-key");
              setSaved(false); setKey(""); toast("Gemini key removed.");
            }}>Remove</button>
          </div>
        </div>
      )}
    </div>
  );
}

function CommandCenter({ toast, refresh }: { toast: (t: string, e?: boolean) => void; refresh: () => void }) {
  const [prompt, setPrompt] = useState("");
  const [agent, setAgent] = useState("auto");
  const [agents, setAgents] = useState<Row[]>([]);
  const [result, setResult] = useState<Row>(null);
  const [history, setHistory] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);

  const loadHistory = useCallback(() => {
    void api("/api/prompt-history?limit=10", {}, true).then((j) => setHistory(j.data ?? [])).catch(() => undefined);
  }, []);
  useEffect(() => {
    void api("/api/agents?limit=50").then((j) => setAgents(j.data ?? [])).catch(() => undefined);
    loadHistory();
  }, [loadHistory]);

  async function run(p: string) {
    if (!p.trim() || busy) return;
    setBusy(true);
    setResult(null);
    try {
      const json = await post("/api/command", { prompt: p, agent });
      setResult(json);
      refresh();
      loadHistory();
    } catch (e) {
      toast(errMsg(e, "Command failed"), true);
    } finally { setBusy(false); }
  }

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#6b3fa0" }}>✦</span>
        <div>
          <h1>AI Command Center</h1>
          <div className="sub">Type what you want done. Agents execute it and verify the result in the database.</div>
        </div>
      </div>
      <div className="card">
        <div className="cbody">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              className="cmdinput"
              placeholder='Try: "Qualify hot leads" or "Create lead Sara Ali at Ali Textiles"'
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void run(prompt); }}
              aria-label="AI command prompt"
            />
            <select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent" style={{ border: "1px solid var(--line)", borderRadius: 9, padding: "8px" }}>
              <option value="auto">Auto-route agent</option>
              {agents.map((a) => <option key={a.id} value={a.code}>{a.name}</option>)}
            </select>
            <button className="btn primary" disabled={busy || !prompt.trim()}
              title={busy ? "A command is running" : prompt.trim() ? "Execute this command" : "Type a command first, or pick an example below"}
              onClick={() => void run(prompt)}>{busy ? "Running…" : "Execute"}</button>
            {(prompt || result) && (
              <button className="btn" onClick={() => { setPrompt(""); setResult(null); }}>Clear</button>
            )}
          </div>
          <div className="chips" style={{ paddingTop: 12 }}>
            {COMMAND_EXAMPLES.map((ex) => (
              <button key={ex} className="chip" onClick={() => { setPrompt(ex); void run(ex); }}>{ex}</button>
            ))}
          </div>
          {result && (
            <div className="cmdresult">
              <span className={result.status === "awaiting_approval" ? "pill amber" : "pill green"}>{result.status}</span>{" "}
              {result.intent && <span className="pill purple">{result.intent}</span>}{" "}
              <span className="pill">{brainLabel(result)}</span>
              <p style={{ margin: "10px 0" }}>{result.result}</p>
              {Array.isArray(result.plan) && result.plan.length > 0 && (
                <div className="mut small">Plan: {result.plan.join(" → ")}</div>
              )}
              {result.verification && (
                <div className="verify">Verification: {typeof result.verification === "string" ? result.verification : JSON.stringify(result.verification)}</div>
              )}
            </div>
          )}
          <GeminiKeyPanel toast={toast} />
        </div>
      </div>
      <div className="card" style={{ marginTop: 10 }}>
        <div className="chead"><h2>Prompt History</h2></div>
        <div className="cbody">
          {history.length === 0 && <div className="mut">No prompts yet.</div>}
          {history.map((h) => (
            <div key={h.id} className="actrow">
              <div style={{ flex: 1 }}>
                <b>{h.prompt}</b> <span className="pill grey">{h.intent}</span> <span className={pillClass(h.status ?? "")}>{h.status}</span>
                <div className="mut small">{h.result}</div>
              </div>
              <button className="btn sm" disabled={busy} title="Run this prompt again"
                onClick={() => { setPrompt(h.prompt); void run(h.prompt); }}>↻ Rerun</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Agent Workspace (parallel sessions) ---------------- */
function defaultTask(agent: Row): string {
  if (agent.cloud?.includes("Service")) return "Triage urgent cases";
  if (agent.cloud?.includes("Marketing")) return "Campaign performance report";
  if (/qualif/i.test(agent.name ?? "")) return "Qualify hot leads";
  return "Forecast the pipeline";
}
function parseSteps(run: Row): Row[] {
  let steps = run?.steps;
  if (typeof steps === "string") { try { steps = JSON.parse(steps); } catch { steps = []; } }
  return Array.isArray(steps) ? steps : [];
}
const isLiveRun = (r: Row) => ["queued", "running"].includes(String(r?.status ?? "").toLowerCase());

async function fetchRuns(agentId?: string): Promise<Row[]> {
  const qs = agentId ? `?agentId=${encodeURIComponent(agentId)}&limit=25` : "?limit=50";
  try {
    const j = await api(`/api/agents/runs${qs}`, {}, true);
    return j.data ?? j.runs ?? (Array.isArray(j) ? j : []);
  } catch {
    const j = await api(`/api/agent-runs${qs}`, {}, true).catch(() => ({ data: [] }));
    const all: Row[] = j.data ?? [];
    return agentId ? all.filter((r) => r.agentId === agentId || r.agent?.id === agentId) : all;
  }
}

function AgentWorkspace({ toast, limits, refresh }: {
  toast: (t: string, e?: boolean) => void; limits: Limits | null; refresh: () => void;
}) {
  const [agents, setAgents] = useState<Row[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [runs, setRuns] = useState<Row[]>([]);
  const [allRuns, setAllRuns] = useState<Row[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [form, setForm] = useState({ name: "", cloud: "Sales Cloud", role: "", instructions: "", autonomy: "Act with approval" });
  const [trainText, setTrainText] = useState("");
  const [selfTest, setSelfTest] = useState<Record<string, string>>({});
  const [parallelBusy, setParallelBusy] = useState(false);
  const selectedRef = useRef("");
  selectedRef.current = selectedId;

  const selected = agents.find((a) => a.id === selectedId) ?? agents[0];

  const loadAgents = useCallback(async () => {
    const j = await api("/api/agents?limit=50", {}, true).catch(() => ({ data: [] }));
    const list: Row[] = j.data ?? [];
    setAgents(list);
    if (!selectedRef.current && list.length) setSelectedId(list[0].id);
    return list;
  }, []);

  const loadRuns = useCallback(async (agentId: string) => {
    if (!agentId) return;
    const real = await fetchRuns(agentId);
    setRuns((prev) => {
      // keep optimistic queued runs until the server run for the same task appears
      const temps = prev.filter((r) => String(r.id).startsWith("tmp-") && !real.some((x) => x.task === r.task));
      return [...temps, ...real];
    });
  }, []);

  const loadAllRuns = useCallback(async () => {
    setAllRuns(await fetchRuns());
  }, []);

  useEffect(() => { void loadAgents(); void loadAllRuns(); }, [loadAgents, loadAllRuns]);
  useEffect(() => { if (selectedId) void loadRuns(selectedId); }, [selectedId, loadRuns]);

  // Live polling: while anything is queued/running, refresh step logs + statuses every 2s.
  const anyLive = runs.some(isLiveRun) || allRuns.some(isLiveRun) ||
    agents.some((a) => ["working", "running", "queued"].includes(String(a.status ?? "").toLowerCase()));
  useEffect(() => {
    if (!anyLive) return;
    const t = setInterval(() => {
      if (selectedRef.current) void loadRuns(selectedRef.current);
      void loadAllRuns();
      void loadAgents();
    }, 2000);
    return () => clearInterval(t);
  }, [anyLive, loadRuns, loadAllRuns, loadAgents]);

  const activeByAgent = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of allRuns) {
      if (!isLiveRun(r)) continue;
      const id = r.agentId ?? r.agent?.id;
      if (id && map[id] !== "running") map[id] = String(r.status).toLowerCase();
    }
    for (const r of runs) {
      if (isLiveRun(r) && selectedId) map[selectedId] = String(r.status).toLowerCase();
    }
    return map;
  }, [allRuns, runs, selectedId]);

  // Assign and return immediately: the user can switch agents and assign more
  // tasks while this one runs in the background (parallel sessions).
  function assignTask(agent: Row) {
    const task = (drafts[agent.id] ?? "").trim() || defaultTask(agent);
    const tempId = `tmp-${Date.now()}-${agent.id}`;
    if (agent.id === selectedRef.current) {
      setRuns((rs) => [{ id: tempId, agentId: agent.id, task, status: "queued", steps: [{ label: "Queued", detail: "Waiting for agent to start", state: "queued" }], startedAt: new Date().toISOString() }, ...rs]);
    }
    setDrafts((d) => ({ ...d, [agent.id]: "" }));
    setAgents((as) => as.map((a) => (a.id === agent.id ? { ...a, status: "queued" } : a)));
    toast(`Task assigned to ${agent.name} — running in the background. You can switch agents and assign more.`);
    void (async () => {
      try {
        await post("/api/agents/run", { agent: agent.id, task });
        refresh();
      } catch (e) {
        toast(`${agent.name}: ${errMsg(e, "Task failed")}`, true);
        setRuns((rs) => rs.map((r) => (r.id === tempId ? { ...r, status: "failed", output: errMsg(e, "Task failed") } : r)));
      } finally {
        if (selectedRef.current) void loadRuns(selectedRef.current);
        void loadAllRuns();
        void loadAgents();
      }
    })();
  }

  async function runAllParallel() {
    setParallelBusy(true);
    try {
      const items = agents.filter((a) => a.enabled !== false)
        .map((a) => ({ agent: a.id, task: (drafts[a.id] ?? "").trim() || defaultTask(a) }));
      const json = await post("/api/agents/run-parallel", { items });
      const count = json.data?.length ?? items.length;
      toast(`${count} agents running in parallel${json.durationMs ? ` (${json.durationMs}ms)` : ""}. Watch each session's live log.`);
      refresh();
    } catch (e) {
      toast(errMsg(e, "Parallel run failed"), true);
    } finally {
      setParallelBusy(false);
      if (selectedRef.current) void loadRuns(selectedRef.current);
      void loadAllRuns();
      void loadAgents();
    }
  }

  async function createAgent() {
    if (!form.name.trim()) { setCreateError("Give the agent a name first."); return; }
    setCreateError("");
    try {
      const json = await post("/api/agents", {
        ...form,
        role: form.role || "Custom agent",
        instructions: form.instructions || "Help the team across the CRM.",
      });
      toast(`Created agent ${json.data?.name ?? form.name} ✓ verified.`);
      setCreating(false);
      setForm({ name: "", cloud: "Sales Cloud", role: "", instructions: "", autonomy: "Act with approval" });
      const list = await loadAgents();
      const created = list.find((a) => a.id === json.data?.id);
      if (created) setSelectedId(created.id);
    } catch (e) {
      // plan-limit and validation errors from the API are shown in the form
      setCreateError(errMsg(e, "Could not create agent."));
    }
  }

  async function train(agent: Row) {
    const rule = trainText.trim();
    if (!rule) return;
    setTrainText("");
    try {
      const json = await post("/api/command", { prompt: `Train ${agent.name}: ${rule}` });
      toast(json.result ?? `${agent.name} learned the new rule.`);
      void loadAgents();
    } catch (e) {
      toast(errMsg(e, "Training failed"), true);
    }
  }

  async function runSelfTest(agent: Row) {
    setSelfTest((s) => ({ ...s, [agent.id]: "Running self-test…" }));
    try {
      const json = await post("/api/agents/self-test", { agentId: agent.id });
      const d = json.data ?? json;
      const passed = d.passed ?? d.pass ?? d.results?.filter((r: Row) => r.passed ?? r.ok).length;
      const total = d.total ?? d.results?.length;
      const label = passed !== undefined && total !== undefined
        ? `Self-test: ${passed}/${total} passed`
        : `Self-test: ${d.result ?? d.output ?? "completed"}`;
      setSelfTest((s) => ({ ...s, [agent.id]: label }));
      toast(`${agent.name} — ${label}`);
    } catch (e) {
      setSelfTest((s) => ({ ...s, [agent.id]: `Self-test failed: ${errMsg(e, "error")}` }));
      toast(errMsg(e, "Self-test failed"), true);
    }
  }

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#6b3fa0" }}>⬢</span>
        <div>
          <h1>Agent Workspace</h1>
          <div className="sub">
            {agents.length} agent{agents.length === 1 ? "" : "s"}
            {limits?.maxAgents && limits.maxAgents < 999 ? ` of ${limits.maxAgents} on your plan` : ""} · assign tasks to several agents at once — they run in parallel.
          </div>
        </div>
        <span className="spacer" />
        <button className="btn" disabled={parallelBusy || agents.length === 0}
          title={agents.length === 0 ? "Create an agent first" : "Run every enabled agent in parallel"} onClick={() => void runAllParallel()}>
          {parallelBusy ? "Starting…" : "▶ Run All Parallel"}
        </button>
        <button className="btn primary" onClick={() => { setCreating((c) => !c); setCreateError(""); }}>New Agent</button>
      </div>

      {creating && (
        <div className="card" style={{ marginBottom: 10 }}>
          <div className="chead"><h2>Create Agent</h2></div>
          <div className="cbody">
            {createError && <div className="autherr" role="alert">{createError}</div>}
            <div className="formgrid">
              <label className="f"><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Onboarding Agent" /></label>
              <label className="f"><span>Cloud</span>
                <select value={form.cloud} onChange={(e) => setForm({ ...form, cloud: e.target.value })}>
                  {["Sales Cloud", "Service Cloud", "Marketing Cloud"].map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="f"><span>Role</span><input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder="What this agent owns" /></label>
              <label className="f"><span>Instructions</span><input value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} placeholder="How it should work" /></label>
              <label className="f"><span>Autonomy</span>
                <select value={form.autonomy} onChange={(e) => setForm({ ...form, autonomy: e.target.value })}>
                  {["Suggest only", "Act with approval", "Full autonomy"].map((o) => <option key={o}>{o}</option>)}
                </select>
              </label>
            </div>
            <div style={{ marginTop: 8, display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => setCreating(false)}>Cancel</button>
              <button className="btn primary" onClick={() => void createAgent()}>Create Agent</button>
            </div>
          </div>
        </div>
      )}

      <div className="workspace">
        <div className="agentlist" aria-label="Agents">
          <div className="lhead"><h2>Agents</h2><span className="spacer" /><span className="mut small">{agents.length} total</span></div>
          {agents.length === 0 && <div className="empty">No agents yet. Create your first agent.</div>}
          {agents.map((a) => {
            const dot = agentDot(a, activeByAgent[a.id]);
            return (
              <button key={a.id} className={`agentitem${selected?.id === a.id ? " active" : ""}`} onClick={() => setSelectedId(a.id)}>
                <span className={`dot ${dot}`} title={dot} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="aname">{a.name}</span>
                  <span className="mut small" style={{ display: "block" }}>{a.cloud} · {a.role}</span>
                  <span className="mut small">{a.tasksDone ?? 0} tasks done · {dot}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="session">
          {!selected ? (
            <div className="empty">Select an agent to open its session.</div>
          ) : (
            <>
              <div className="sessionhead">
                <img className="oiimg lg" src="/icons/nuraxo-circle-192.png" alt="Nuraxo agent" width={40} height={40} />
                <div style={{ flex: 1, minWidth: 200 }}>
                  <h2>{selected.name} <span className="mut small">{selected.code}</span></h2>
                  <div className="mut small">{selected.role} · {selected.cloud} · {selected.autonomy}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                    <span className={pillClass(activeByAgent[selected.id] ?? selected.status ?? "idle")}>{activeByAgent[selected.id] ?? selected.status ?? "idle"}</span>
                    <span className="pill grey">{selected.tasksDone ?? 0} tasks done</span>
                    {selfTest[selected.id] && <span className="pill purple">{selfTest[selected.id]}</span>}
                  </div>
                  {selected.instructions && <p className="mut" style={{ margin: "8px 0 0" }}>{selected.instructions}</p>}
                  {(selected.tools?.length ?? 0) > 0 && (
                    <div className="small" style={{ marginTop: 6 }}><b>Tools:</b> {selected.tools.map((t: Row) => t.name).join(", ")}</div>
                  )}
                  {(selected.rules?.length ?? 0) > 0 && (
                    <div className="small" style={{ marginTop: 4 }}><b>Training:</b> {selected.rules.map((r: Row) => r.text).join(" ")}</div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button className="btn sm" onClick={() => void runSelfTest(selected)}>Self-Test</button>
                  <button className="btn sm" title={selected.enabled === false ? "Enable this agent so it can run tasks" : "Disable this agent (it will not run new tasks)"}
                    onClick={async () => {
                      try {
                        await patch(`/api/agents/${selected.id}`, { enabled: selected.enabled === false });
                        toast(`${selected.name} ${selected.enabled === false ? "enabled" : "disabled"}.`);
                        void loadAgents();
                      } catch (e) { toast(errMsg(e, "Update failed"), true); }
                    }}>{selected.enabled === false ? "Enable" : "Disable"}</button>
                  <select value={selected.autonomy ?? "Act with approval"} aria-label="Agent autonomy"
                    style={{ border: "1px solid var(--line)", borderRadius: 7, padding: "6px 8px" }}
                    onChange={async (e) => {
                      try {
                        await patch(`/api/agents/${selected.id}`, { autonomy: e.target.value });
                        toast(`${selected.name} autonomy → ${e.target.value}. Sensitive actions still need approval unless Full autonomy.`);
                        void loadAgents();
                      } catch (err) { toast(errMsg(err, "Update failed"), true); }
                    }}>
                    {["Suggest only", "Act with approval", "Full autonomy"].map((o) => <option key={o}>{o}</option>)}
                  </select>
                  <button className="btn sm danger" title="Delete this agent and its run history"
                    onClick={async () => {
                      if (!confirm(`Delete agent ${selected.name}? Its runs and training rules are removed too.`)) return;
                      try {
                        await api(`/api/agents/${selected.id}`, { method: "DELETE" });
                        toast(`Agent ${selected.name} deleted.`);
                        setSelectedId("");
                        void loadAgents(); refresh();
                      } catch (e) { toast(errMsg(e, "Delete failed"), true); }
                    }}>Delete</button>
                </div>
              </div>

              <div className="composer">
                <label className="f">
                  <span>Assign a task to {selected.name}</span>
                  <textarea
                    value={drafts[selected.id] ?? ""}
                    placeholder={defaultTask(selected)}
                    aria-label={`Task for ${selected.name}`}
                    onChange={(e) => setDrafts((d) => ({ ...d, [selected.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) assignTask(selected);
                    }}
                  />
                </label>
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 9, flexWrap: "wrap" }}>
                  <button className="btn primary" disabled={selected.enabled === false}
                    title={selected.enabled === false ? "This agent is disabled — enable it above to assign tasks" : "Assign and run in the background"}
                    onClick={() => assignTask(selected)}>Assign Task</button>
                  {selected.enabled === false && <span className="pill amber">Agent disabled — enable it to assign tasks</span>}
                  <span className="mut small">Runs in the background — switch to another agent and assign a different task in parallel.</span>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                  <input
                    style={{ flex: 1, minWidth: 220, border: "1px solid var(--line)", borderRadius: 7, padding: "7px 10px" }}
                    placeholder={`Train ${selected.name}: type a rule it should learn…`}
                    value={trainText}
                    aria-label="Train agent"
                    onChange={(e) => setTrainText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") void train(selected); }}
                  />
                  <button className="btn" disabled={!trainText.trim()} title={trainText.trim() ? "Save this training rule" : "Type a rule first"} onClick={() => void train(selected)}>Train</button>
                </div>
              </div>

              <div className="runlog">
                <div className="kpilabel" style={{ marginTop: 6 }}>Queue & run history {anyLive && <span className="pill green">live</span>}</div>
                {runs.length === 0 && <div className="mut" style={{ padding: "14px 0" }}>No runs yet for {selected.name}. Assign a task above.</div>}
                {runs.map((r) => {
                  const steps = parseSteps(r);
                  const live = isLiveRun(r);
                  return (
                    <div key={r.id} className={`run${live ? " live" : ""}`}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <span className="rtask">{r.task}</span>
                        <span className={pillClass(String(r.status ?? "").toLowerCase())}>{r.status}</span>
                        {r.verification?.brain && <span className="pill">{brainLabel(r.verification)}</span>}
                        <span className="spacer" />
                        <span className="mut small">{r.startedAt || r.createdAt ? new Date(r.startedAt ?? r.createdAt).toLocaleString() : ""}</span>
                      </div>
                      {steps.length > 0 && (
                        <ul className="steplog">
                          {steps.map((s, i) => {
                            const state = String(s.state ?? s.status ?? "done").toLowerCase();
                            const mark = ["done", "completed", "ok"].includes(state) ? "✓"
                              : state === "running" ? "●"
                              : state === "failed" ? "✕" : "…";
                            const cls = ["done", "completed", "ok"].includes(state) ? "done" : state;
                            return (
                              <li key={i}>
                                <span className={`stepmark ${cls}`}>{mark}</span>
                                <span>
                                  <b>{s.label ?? s.title ?? `Step ${i + 1}`}</b>
                                  {s.detail && <span className="mut"> — {s.detail}</span>}
                                  {s.at && <span className="mut small"> · {new Date(s.at).toLocaleTimeString()}</span>}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {r.output && <div className="runout">{r.output}</div>}
                      {r.verification && (
                        <div className="verify">Verification: {typeof r.verification === "string" ? r.verification : JSON.stringify(r.verification)}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <Approvals toast={toast} refresh={refresh} embedded />
      </div>
    </div>
  );
}

/* ---------------- approvals inbox ---------------- */
function Approvals({ toast, refresh, embedded = false }: {
  toast: (t: string, e?: boolean) => void; refresh: () => void; embedded?: boolean;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState("Pending");
  const load = useCallback(() => {
    void api("/api/approvals?limit=50", {}, true).then((j) => setRows(j.data ?? [])).catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  async function decide(row: Row, approve: boolean) {
    setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, status: approve ? "Approved" : "Rejected" } : r))); // optimistic
    try {
      const json = await post(`/api/approvals/${row.id}/decide`, { approve });
      toast(json.execution ?? (approve ? "Approved and executed." : "Rejected."));
      load();
      refresh();
    } catch (e) {
      toast(errMsg(e, "Decision failed"), true);
      load();
    }
  }

  const pending = rows.filter((r) => r.status === "Pending").length;
  const shown = filter === "All" ? rows : rows.filter((r) => r.status === filter);
  return (
    <div>
      {!embedded && (
        <div className="pagehead">
          <span className="oi lg" style={{ background: "#ba0517" }}>✓</span>
          <div>
            <h1>Approvals Inbox</h1>
            <div className="sub">Sensitive agent actions wait here for a human decision.</div>
          </div>
        </div>
      )}
      <div className="card">
        <div className="chead"><h2>Approvals Inbox</h2>{pending > 0 && <span className="pill amber">{pending} pending</span>}
          <span className="spacer" />
          <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter approvals"
            style={{ border: "1px solid var(--line)", borderRadius: 7, padding: "6px 8px" }}>
            {["Pending", "Approved", "Rejected", "All"].map((o) => <option key={o}>{o}</option>)}
          </select>
          <button className="btn sm" onClick={load}>↻ Refresh</button>
        </div>
        <div className="cbody">
          {shown.length === 0 && <div className="mut">No {filter === "All" ? "" : filter.toLowerCase() + " "}approval requests.</div>}
          {shown.map((r) => (
            <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "9px 0", borderBottom: "1px solid var(--line-soft)", flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <b>{r.recordName}</b> <span className="pill grey">{r.actionType}</span>
                <div className="mut small">
                  {r.process?.name ?? "AI Command Center"} · requested by {r.requestedBy} · {new Date(r.createdAt).toLocaleString()}
                  {r.decidedBy ? ` · decided by ${r.decidedBy}${r.decidedAt ? ` ${new Date(r.decidedAt).toLocaleString()}` : ""}` : ""}
                </div>
              </div>
              <span className={pillClass(r.status)}>{r.status}</span>
              {r.status === "Pending" && (
                <>
                  <button className="btn primary sm" onClick={() => void decide(r, true)}>Approve & Execute</button>
                  <button className="btn danger sm" onClick={() => void decide(r, false)}>Reject</button>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- setup / admin ---------------- */
const SETUP_SECTIONS: [string, [string, string][]][] = [
  ["Administration", [["users", "Users"], ["profiles", "Profiles"], ["roles", "Roles"], ["permissionSets", "Permission Sets"], ["groups", "Groups & Queues"], ["login", "Login History"], ["audit", "Setup Audit Trail"]]],
  ["Process Automation", [["flows", "Flows"], ["templates", "Email Templates"], ["approvalProcesses", "Approval Processes"], ["validationRules", "Validation Rules"], ["setupItems", "Rules & Labels"]]],
  ["Integrations", [["integrations", "Integrations Hub"], ["webtolead", "Web-to-Lead"], ["webtocase", "Web-to-Case"]]],
  ["Company & Security", [["company", "Company Information"], ["security", "Security & AI Autonomy"], ["sharing", "Sharing Settings"]]],
];

const singularOf = (t: string) => t.replace(/ies$/, "y").replace(/sses$/, "ss").replace(/s$/, "");
type SetupField = { key: string; label: string; type?: "text" | "textarea" | "checkbox" | "password"; options?: string[]; relOptions?: Row[]; required?: boolean };

function SetupCrud({ title, resource, rows, columns, fields, toast, onChanged, createPath, createNote, rowAction, canDelete = true }: {
  title: string; resource: string; rows: Row[];
  columns: [string, string, ((r: Row) => Row)?][];
  fields: SetupField[];
  toast: (t: string, e?: boolean) => void; onChanged: () => void;
  createPath?: string; createNote?: string;
  rowAction?: (r: Row) => React.ReactNode; canDelete?: boolean;
}) {
  const [editing, setEditing] = useState<Row>(null); // null | {} new | row
  const [values, setValues] = useState<Row>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function open(row: Row | null) {
    setError("");
    const v: Row = {};
    for (const f of fields) {
      v[f.key] = row ? (f.type === "checkbox" ? Boolean(row[f.key]) : row[f.key] ?? "") : (f.type === "checkbox" ? false : f.options?.[0] ?? "");
    }
    setValues(v);
    setEditing(row ?? {});
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const payload: Row = { ...values };
      for (const f of fields) if (payload[f.key] === "") payload[f.key] = null;
      if (editing?.id) {
        delete payload.password;
        await patch(`/api/${resource}/${editing.id}`, payload);
        toast(`${singularOf(title)} updated ✓ verified.`);
      } else {
        await post(createPath ?? `/api/${resource}`, payload);
        toast(`${singularOf(title)} created ✓ verified.`);
      }
      setEditing(null);
      onChanged();
    } catch (err) { setError(errMsg(err, "Save failed")); }
    finally { setBusy(false); }
  }
  async function remove(row: Row) {
    if (!confirm(`Delete ${row.code ?? row.name ?? "this record"}? This cannot be undone.`)) return;
    try {
      await api(`/api/${resource}/${row.id}`, { method: "DELETE" });
      toast("Deleted ✓ verified.");
      onChanged();
    } catch (err) { toast(errMsg(err, "Delete failed — it may still be referenced by other records."), true); }
  }
  return (
    <div className="card">
      <div className="chead">
        <h2>{title}</h2><span className="pill grey">{rows.length}</span>
        <span className="spacer" />
        <button className="btn primary sm" onClick={() => open(null)}>New {singularOf(title)}</button>
      </div>
      <div className="cbody">
        {createNote && <p className="mut small" style={{ marginTop: 0 }}>{createNote}</p>}
        {editing !== null && (
          <form onSubmit={(e) => void save(e)} style={{ marginBottom: 10 }}>
            <div className="kpilabel">{editing.id ? `Edit ${editing.code ?? editing.name ?? ""}` : `New ${singularOf(title)}`}</div>
            {error && <div className="autherr" role="alert">{error}</div>}
            <div className="formgrid">
              {fields.filter((f) => !(editing.id && f.type === "password")).map((f) => (
                <label key={f.key} className={`f${f.type === "textarea" ? " wide" : ""}`}>
                  <span>{f.label}</span>
                  {f.type === "checkbox" ? (
                    <input type="checkbox" checked={Boolean(values[f.key])}
                      onChange={(e) => setValues({ ...values, [f.key]: e.target.checked })} />
                  ) : f.options ? (
                    <select value={values[f.key] ?? f.options[0]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                      {f.options.map((o) => <option key={o}>{o}</option>)}
                    </select>
                  ) : f.relOptions ? (
                    <select value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                      <option value="">— None —</option>
                      {f.relOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                    </select>
                  ) : f.type === "textarea" ? (
                    <textarea rows={4} value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
                  ) : (
                    <input type={f.type === "password" ? "password" : "text"} required={f.required}
                      value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
                  )}
                </label>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 6 }}>
              <button type="button" className="btn sm" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="btn primary sm" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
            </div>
          </form>
        )}
        <div className="tablewrap">
          <table>
            <thead><tr>{columns.map(([k, label]) => <th key={k}>{label}</th>)}<th>Actions</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {columns.map(([k, , get], j) => {
                    const v = get ? get(r) : r[k];
                    return <td key={k}>{j === 0 ? <b>{fmt(k, v)}</b> : isPill(k) && v ? <span className={pillClass(String(v))}>{String(v)}</span> : fmt(k, v)}</td>;
                  })}
                  <td>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button className="btn sm" onClick={() => open(r)}>Edit</button>
                      {rowAction?.(r)}
                      {canDelete && <button className="btn sm danger" onClick={() => void remove(r)}>Delete</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <div className="empty">No records yet — use the New button.</div>}
        </div>
      </div>
    </div>
  );
}

function Setup({ toast, user, limits }: { toast: (t: string, e?: boolean) => void; user: AuthUser; limits: Limits | null }) {
  const [data, setData] = useState<Row>(null);
  const [section, setSection] = useState("users");
  const [key, setKey] = useState("");
  const [webLead, setWebLead] = useState({ name: "", company: "", email: "" });
  const [webCase, setWebCase] = useState({ subject: "", email: "", priority: "Medium" });
  const [builderFlow, setBuilderFlow] = useState<Row>(null);
  const [flowTypePicker, setFlowTypePicker] = useState(false);
  const [settingEdits, setSettingEdits] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    void api("/api/setup", {}, true).then(setData).catch((e) => toast(errMsg(e, "Could not load setup"), true));
  }, [toast]);
  useEffect(() => { load(); setKey(geminiKey()); }, [load]);

  if (!data) return <div className="card"><div className="cbody"><div className="skeleton" /><div className="skeleton" /></div></div>;
  const setting = (k: string) => data.settings?.find((s: Row) => s.key === k)?.value ?? {};

  async function saveSetting(settingKey: string) {
    const current = { ...(setting(settingKey) as Row) };
    for (const [k, v] of Object.entries(settingEdits)) {
      if (k.startsWith(`${settingKey}.`)) current[k.slice(settingKey.length + 1)] = v;
    }
    try {
      const existing = data.settings?.find((s: Row) => s.key === settingKey);
      if (existing) await patch(`/api/org-settings/${existing.id}`, { value: current });
      else await post("/api/org-settings", { key: settingKey, value: current });
      toast(`${settingKey} settings saved ✓ verified.`);
      setSettingEdits({});
      load();
    } catch (e) { toast(errMsg(e, "Could not save settings"), true); }
  }
  const settingForm = (settingKey: string, extra: React.ReactNode) => (
    <div>
      <div className="formgrid">
        {extra}
        {Object.entries(setting(settingKey)).map(([k, v]) => (
          <label key={k} className="f"><span>{k}</span>
            <input value={settingEdits[`${settingKey}.${k}`] ?? String(v)}
              onChange={(e) => setSettingEdits({ ...settingEdits, [`${settingKey}.${k}`]: e.target.value })} />
          </label>
        ))}
      </div>
      <button className="btn primary sm" style={{ marginTop: 8 }} onClick={() => void saveSetting(settingKey)}>Save {settingKey} settings</button>
    </div>
  );

  async function runFlow(flow: Row) {
    try {
      const json = await post(`/api/flows/${flow.id}/run`, { recordName: "Manual test run" });
      toast(`Flow ${flow.code} executed: ${(json.steps ?? []).join(" · ")}`);
      load();
    } catch (e) { toast(errMsg(e, "Flow run failed"), true); }
  }
  async function toggleFlow(flow: Row) {
    const next = flow.status === "Active" ? "Draft" : "Active";
    try {
      await patch(`/api/flows/${flow.id}`, { status: next });
      toast(`Flow ${flow.code} ${next === "Active" ? "activated" : "deactivated (Draft)"} ✓`);
      load();
    } catch (e) { toast(errMsg(e, "Could not update flow"), true); }
  }
  async function toggleIntegration(it: Row) {
    try {
      await patch(`/api/integrations/${it.id}`, { connected: !it.connected });
      toast(`${it.name} ${!it.connected ? "marked connected — sends stay simulated until real provider credentials are added" : "disconnected"}.`);
      load();
    } catch (e) { toast(errMsg(e, "Update failed"), true); }
  }
  async function testIntegration(it: Row) {
    try {
      const json = await post("/api/integration-test", { integrationId: it.id });
      toast(json.note ?? "Test logged as simulated — nothing was sent.");
      load();
    } catch (e) { toast(errMsg(e, "Test failed"), true); }
  }
  async function setAutonomy(mode: string) {
    try {
      const json = await post("/api/command", { prompt: `set autonomy to ${mode}` });
      toast(json.result ?? "Autonomy updated.");
      load();
    } catch (e) { toast(errMsg(e, "Could not update autonomy"), true); }
  }
  async function toggleUserActive(u: Row) {
    try {
      await patch(`/api/users/${u.id}`, { active: u.active === false });
      toast(`${u.name} ${u.active === false ? "reactivated" : "deactivated — they can no longer sign in"}.`);
      load();
    } catch (e) { toast(errMsg(e, "Update failed"), true); }
  }

  const table = (heads: string[], rows: Row[][], keys: string[]) => (
    <div className="tablewrap">
      <table>
        <thead><tr>{heads.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{keys.map((k, j) => <td key={k}>{j === 0 ? <b>{fmt(k, r[j])}</b> : isPill(k) && r[j] ? <span className={pillClass(String(r[j]))}>{String(r[j])}</span> : fmt(k, r[j])}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <div className="empty">Nothing recorded yet.</div>}
    </div>
  );
  const card = (title: string, body: React.ReactNode) => (
    <div className="card"><div className="chead"><h2>{title}</h2><span className="spacer" />
      <button className="btn sm" onClick={load}>↻ Refresh</button></div><div className="cbody">{body}</div></div>
  );

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#444" }}>⚙</span>
        <div>
          <h1>Setup</h1>
          <div className="sub">Administration, automation, integrations and security for {user.company ?? "your workspace"}.</div>
        </div>
        <span className="spacer" />
        <button className="btn" onClick={load}>↻ Refresh setup</button>
      </div>
      <div className="setupgrid">
        <div className="setupnav">
          {SETUP_SECTIONS.map(([group, items]) => (
            <div key={group}>
              <div className="grp">{group}</div>
              {items.map(([key2, label]) => (
                <button key={key2} className={section === key2 ? "active" : ""} onClick={() => setSection(key2)}>{label}</button>
              ))}
            </div>
          ))}
        </div>
        <div>
          {section === "users" && (
            <SetupCrud title="Users" resource="users" rows={data.users ?? []} toast={toast} onChanged={load}
              createPath="/api/admin-users" canDelete={false}
              createNote={`New users get a temporary password you set here and count toward your ${user.plan} plan limit (${fmtLimit(limits?.maxUsers)} active users). Deactivate instead of deleting so history stays intact.`}
              columns={[["code", "Code"], ["name", "Name"], ["email", "Email"],
                ["profile", "Profile", (u) => u.profile?.name], ["role", "Role", (u) => u.role?.name],
                ["title", "Title"], ["status", "Status", (u) => (u.active === false ? "Inactive" : "Active")]]}
              fields={[
                { key: "name", label: "Full name", required: true },
                { key: "email", label: "Email", required: true },
                { key: "password", label: "Temporary password (new users, min. 8)", type: "password" },
                { key: "title", label: "Title" }, { key: "department", label: "Department" }, { key: "phone", label: "Phone" },
                { key: "profileId", label: "Profile", relOptions: data.profiles ?? [] },
                { key: "roleId", label: "Role", relOptions: data.roles ?? [] },
              ]}
              rowAction={(u) => (
                <button className="btn sm" disabled={u.id === user.id}
                  title={u.id === user.id ? "You cannot deactivate your own account" : u.active === false ? "Reactivate this user" : "Deactivate — blocks sign-in, keeps history"}
                  onClick={() => void toggleUserActive(u)}>
                  {u.active === false ? "Reactivate" : "Deactivate"}
                </button>
              )} />
          )}
          {section === "profiles" && (
            <SetupCrud title="Profiles" resource="profiles" rows={data.profiles ?? []} toast={toast} onChanged={load}
              columns={[["code", "Code"], ["name", "Profile"], ["users", "Users", (p) => p._count?.users],
                ["agentCreate", "Agent Create"], ["agentRun", "Agent Run"], ["objects", "Objects", (p) => p.permissions?.length]]}
              fields={[{ key: "name", label: "Profile name", required: true },
                { key: "agentCreate", label: "Can create agents", type: "checkbox" },
                { key: "agentRun", label: "Can run agents", type: "checkbox" }]} />
          )}
          {section === "roles" && (
            <SetupCrud title="Roles" resource="roles" rows={data.roles ?? []} toast={toast} onChanged={load}
              columns={[["code", "Code"], ["name", "Role"], ["parent", "Reports To", (r) => r.parent?.name ?? "—"], ["users", "Users", (r) => r._count?.users]]}
              fields={[{ key: "name", label: "Role name", required: true },
                { key: "parentId", label: "Reports to", relOptions: data.roles ?? [] }]} />
          )}
          {section === "permissionSets" && (
            <SetupCrud title="Permission Sets" resource="permission-sets" rows={data.permissionSets ?? []} toast={toast} onChanged={load}
              columns={[["code", "Code"], ["name", "Name"], ["description", "Description"],
                ["users", "Assigned users", (p) => (p.users ?? []).map((x: Row) => x.user?.name).join(", ")]]}
              fields={[{ key: "name", label: "Name", required: true }, { key: "description", label: "Description", type: "textarea" }]} />
          )}
          {section === "groups" && (
            <SetupCrud title="Groups" resource="groups" rows={data.groups ?? []} toast={toast} onChanged={load}
              columns={[["name", "Name"], ["type", "Type"], ["description", "Description"],
                ["members", "Members", (g) => (g.members ?? []).map((m: Row) => m.user?.name).join(", ")]]}
              fields={[{ key: "name", label: "Name", required: true },
                { key: "type", label: "Type", options: ["Public Group", "Queue"] },
                { key: "description", label: "Description" }]} />
          )}
          {section === "login" && card("Login History (read-only audit)", table(
            ["User", "When", "IP", "Status", "Browser"],
            (data.loginHistory ?? []).map((l: Row) => [l.userName, l.createdAt, l.ip, l.status, l.browser]),
            ["user", "createdAt", "ip", "status", "browser"],
          ))}
          {section === "audit" && card("Setup Audit Trail (read-only audit)", table(
            ["When", "User", "Action"],
            (data.audit ?? []).map((a: Row) => [a.createdAt, a.actorName, a.action]),
            ["createdAt", "actorName", "action"],
          ))}
          {section === "flows" && (
            <div className="card">
              <div className="chead">
                <span className="oi" style={{ background: "#0176d3" }}>⎇</span>
                <div>
                  <div className="hl-type">Process Automation</div>
                  <h2 style={{ fontSize: 15 }}>Flows</h2>
                </div>
                <span className="pill grey">{(data.flows ?? []).length}</span>
                <span className="spacer" />
                <button className="btn sm" onClick={load}>↻ Refresh</button>
                <button className="btn primary sm" onClick={() => setFlowTypePicker(true)}>New Flow</button>
              </div>
              <div className="tablewrap">
                <table>
                  <thead><tr><th>Flow Label</th><th>Type</th><th>Object</th><th>Status</th><th>Version</th><th>Runs</th><th>Last Run</th><th>Actions</th></tr></thead>
                  <tbody>
                    {(data.flows ?? []).map((f: Row) => (
                      <tr key={f.id} className="row" onClick={() => setBuilderFlow(f)}>
                        <td><button className="rec" onClick={(e) => { e.stopPropagation(); setBuilderFlow(f); }}>{f.name}</button>
                          <div className="mut small">{f.code}{f.schedule ? ` · ${f.schedule}` : ""}{f.trigger ? ` · ${f.trigger}` : ""}</div></td>
                        <td>{f.type}</td>
                        <td>{f.objectName ?? "—"}</td>
                        <td><span className={pillClass(f.status)}>{f.status}</span></td>
                        <td>v{f.version}</td>
                        <td>{f.runsCount}</td>
                        <td className="mut small">{f.runs?.[0]?.detail ? String(f.runs[0].detail).slice(0, 60) : "—"}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                            <button className="btn sm" onClick={() => setBuilderFlow(f)}>Open in Flow Builder</button>
                            <button className="btn sm" onClick={() => void toggleFlow(f)}>{f.status === "Active" ? "Deactivate" : "Activate"}</button>
                            <button className="btn primary sm" disabled={f.status !== "Active"}
                              title={f.status === "Active" ? "Execute this flow now" : "Activate this flow before running it"}
                              onClick={() => void runFlow(f)}>▶ Run</button>
                            <button className="btn sm danger" onClick={async () => {
                              if (!confirm(`Delete flow ${f.code} ${f.name}?`)) return;
                              try { await api(`/api/flows/${f.id}`, { method: "DELETE" }); toast("Flow deleted."); load(); }
                              catch (e) { toast(errMsg(e, "Delete failed"), true); }
                            }}>Delete</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(data.flows ?? []).length === 0 && <div className="empty">No flows yet — click New Flow to build one in Flow Builder.</div>}
              </div>
              <div className="pager"><span className="mut small">Draft flows cannot run — activate first, like Salesforce. Click a flow to open it in Flow Builder.</span></div>
            </div>
          )}
          {flowTypePicker && (
            <div className="modalback" onClick={() => setFlowTypePicker(false)}>
              <div className="modal" role="dialog" aria-label="New Flow" onClick={(e) => e.stopPropagation()}>
                <div className="chead"><h2>New Flow</h2><span className="spacer" />
                  <button className="btn sm" onClick={() => setFlowTypePicker(false)} aria-label="Close">✕</button></div>
                <div className="cbody">
                  <p className="mut small" style={{ marginTop: 0 }}>Choose the type of automation to build. It opens in Flow Builder as a Draft.</p>
                  <div className="grid g2">
                    {([
                      ["Record-Triggered", "Runs when a record is created or updated.", "⚡"],
                      ["Screen", "Guides users through screens and collects input.", "🖥"],
                      ["Scheduled", "Runs on a schedule, like daily at 09:00.", "🕘"],
                      ["Autolaunched", "Runs from agents, buttons or other flows.", "▶"],
                    ] as [string, string, string][]).map(([type, desc, icon]) => (
                      <button key={type} className="card" style={{ padding: 12 }}
                        onClick={async () => {
                          setFlowTypePicker(false);
                          try {
                            const json = await post("/api/flows", {
                              name: `New ${type} Flow`, type, objectName: "Lead",
                              trigger: type === "Record-Triggered" ? "On create" : "", schedule: type === "Scheduled" ? "Daily 09:00" : "", status: "Draft",
                            });
                            toast("Flow created as Draft — build it, save, then activate.");
                            load();
                            setBuilderFlow({ ...(json.data ?? {}), elements: [] });
                          } catch (e) { toast(errMsg(e, "Could not create flow"), true); }
                        }}>
                        <span className="oi lg" style={{ background: "#0176d3" }}>{icon}</span>
                        <div style={{ fontWeight: 800, marginTop: 6 }}>{type} Flow</div>
                        <div className="mut small">{desc}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
          {builderFlow && (
            <FlowBuilder flow={builderFlow} toast={toast}
              onClose={() => { setBuilderFlow(null); load(); }}
              onChanged={load} />
          )}
          {section === "templates" && (
            <SetupCrud title="Templates" resource="templates" rows={data.templates ?? []} toast={toast} onChanged={load}
              createNote="Test send is simulated and logged only — nothing is delivered until a real provider is connected."
              columns={[["code", "Code"], ["name", "Name"], ["channel", "Channel"], ["subject", "Subject", (t) => t.subject ?? "—"]]}
              fields={[{ key: "name", label: "Name", required: true },
                { key: "channel", label: "Channel", options: ["Email", "WhatsApp"] },
                { key: "subject", label: "Subject" },
                { key: "body", label: "Body", type: "textarea", required: true }]}
              rowAction={(t) => (
                <button className="btn sm" title="Log a simulated test send (not delivered)"
                  onClick={async () => {
                    try {
                      const json = await post("/api/integration-test", { channel: `${t.channel} template ${t.code}`, message: t.subject ?? t.name });
                      toast(json.note ?? "Simulated test logged — nothing sent.");
                    } catch (e) { toast(errMsg(e, "Test failed"), true); }
                  }}>Test send (simulated)</button>
              )} />
          )}
          {section === "approvalProcesses" && (
            <SetupCrud title="Approval Processes" resource="approval-processes" rows={data.approvalProcesses ?? []} toast={toast} onChanged={load}
              columns={[["code", "Code"], ["name", "Process"], ["objectName", "Object"], ["approverName", "Approver"], ["active", "Active"]]}
              fields={[{ key: "name", label: "Process name", required: true },
                { key: "objectName", label: "Object", options: ["Lead", "Account", "Opportunity", "Case", "Campaign", "Agent Action"] },
                { key: "approverName", label: "Approver", required: true },
                { key: "active", label: "Active", type: "checkbox" }]} />
          )}
          {section === "validationRules" && (
            <SetupCrud title="Validation Rules" resource="validation-rules" rows={data.validationRules ?? []} toast={toast} onChanged={load}
              columns={[["code", "Code"], ["name", "Name"], ["objectName", "Object"], ["formula", "Formula"], ["active", "Active"]]}
              fields={[{ key: "name", label: "Name", required: true },
                { key: "objectName", label: "Object", options: ["Lead", "Account", "Contact", "Opportunity", "Case", "Campaign", "Task"] },
                { key: "formula", label: "Formula", required: true },
                { key: "error", label: "Error message", required: true },
                { key: "active", label: "Active", type: "checkbox" }]} />
          )}
          {section === "setupItems" && (
            <SetupCrud title="Rules & Labels" resource="setup-items" rows={data.setupItems ?? []} toast={toast} onChanged={load}
              columns={[["category", "Category"], ["name", "Name"], ["description", "Description"], ["members", "Value"]]}
              fields={[{ key: "category", label: "Category", required: true },
                { key: "name", label: "Name", required: true },
                { key: "description", label: "Description" },
                { key: "members", label: "Value / members" }]} />
          )}
          {section === "integrations" && (
            <div className="grid g3">
              {(data.integrations ?? []).map((it: Row) => (
                <div key={it.id} className="card">
                  <div className="cbody">
                    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <span className="oi lg" style={{ background: it.color ?? "#0066ff" }}>⬢</span>
                      <div>
                        <b>{it.name}</b>
                        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 2 }}>
                          <span className={it.connected ? "pill green" : "pill grey"}>{it.connected ? "Connected" : "Not connected"}</span>
                          <span className="pill amber">sends simulated</span>
                        </div>
                      </div>
                    </div>
                    <p className="mut">{it.description}</p>
                    <div className="mut small">{it._count?.events ?? it.events?.length ?? 0} event(s) logged. Sends are simulated until real provider credentials are connected — nothing is actually sent. Secrets are never stored in the database.</div>
                    <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                      <button className="btn sm primary" onClick={() => void toggleIntegration(it)}>
                        {it.connected ? "Disconnect" : "Connect"}
                      </button>
                      <button className="btn sm" title="Log a simulated test event (not delivered)" onClick={() => void testIntegration(it)}>
                        Test send (simulated)
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {section === "webtolead" && card("Web-to-Lead", (
            <div>
              <p className="mut">Website forms POST to <code>/api/web-to-lead</code> and a Lead is created instantly. Test it here:</p>
              <div className="formgrid">
                <label className="f"><span>Name</span><input value={webLead.name} onChange={(e) => setWebLead({ ...webLead, name: e.target.value })} /></label>
                <label className="f"><span>Company</span><input value={webLead.company} onChange={(e) => setWebLead({ ...webLead, company: e.target.value })} /></label>
                <label className="f"><span>Email</span><input type="email" value={webLead.email} onChange={(e) => setWebLead({ ...webLead, email: e.target.value })} /></label>
              </div>
              <button
                className="btn primary" style={{ marginTop: 8 }}
                disabled={!webLead.name.trim() || !webLead.company.trim()}
                title={webLead.name.trim() && webLead.company.trim() ? "Create this lead via the public endpoint" : "Name and company are required"}
                onClick={async () => {
                  try {
                    const json = await post("/api/web-to-lead", webLead);
                    toast(`Web lead created: ${json.data?.code ?? ""} ${json.data?.name ?? ""} ✓ verified.`);
                    setWebLead({ name: "", company: "", email: "" });
                  } catch (e) { toast(errMsg(e, "Failed"), true); }
                }}
              >Submit Test Lead</button>
              <pre className="code mut small">
{`fetch("https://YOUR-DOMAIN/api/web-to-lead", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name, company, email, phone })
})`}
              </pre>
            </div>
          ))}
          {section === "webtocase" && card("Web-to-Case", (
            <div>
              <p className="mut">Support forms POST to <code>/api/web-to-case</code> and a Case is created instantly. Test it here:</p>
              <div className="formgrid">
                <label className="f wide"><span>Subject</span><input value={webCase.subject} onChange={(e) => setWebCase({ ...webCase, subject: e.target.value })} /></label>
                <label className="f"><span>Email</span><input type="email" value={webCase.email} onChange={(e) => setWebCase({ ...webCase, email: e.target.value })} /></label>
                <label className="f"><span>Priority</span>
                  <select value={webCase.priority} onChange={(e) => setWebCase({ ...webCase, priority: e.target.value })}>
                    {["Low", "Medium", "High", "Critical"].map((p) => <option key={p}>{p}</option>)}
                  </select>
                </label>
              </div>
              <button
                className="btn primary" style={{ marginTop: 8 }}
                disabled={!webCase.subject.trim()}
                title={webCase.subject.trim() ? "Create this case via the public endpoint" : "Subject is required"}
                onClick={async () => {
                  try {
                    const json = await post("/api/web-to-case", webCase);
                    toast(`Web case created: ${json.data?.code ?? ""} ✓ verified.`);
                    setWebCase({ subject: "", email: "", priority: "Medium" });
                  } catch (e) { toast(errMsg(e, "Failed"), true); }
                }}
              >Submit Test Case</button>
            </div>
          ))}
          {section === "company" && card("Company Information", settingForm("company", (
            <>
              <div><div className="kpilabel">Workspace company</div><div>{user.company ?? "—"}</div></div>
              <div><div className="kpilabel">Plan</div><div><span className="planbadge">{user.plan}</span></div></div>
              <div><div className="kpilabel">Slogan</div><div>Innovate. Build. Elevate.</div></div>
              <div><div className="kpilabel">Database</div><div>PostgreSQL via Prisma ORM</div></div>
            </>
          )))}
          {section === "security" && card("Security & AI Autonomy", (
            <div>
              {settingForm("security", null)}
              <h3>AI Autonomy Mode</h3>
              <p className="mut">Current: <b>{data.autonomy}</b>. Sensitive actions (like deletes) require approval unless set to Full.</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {["suggest", "sensitive", "full"].map((m) => (
                  <button key={m} className={`btn sm${data.autonomy === m ? " primary" : ""}`}
                    disabled={data.autonomy === m}
                    title={data.autonomy === m ? "This is the current autonomy mode" : `Switch autonomy to ${m}`}
                    onClick={() => void setAutonomy(m)}>
                    {m === "suggest" ? "Suggest only" : m === "sensitive" ? "Ask for sensitive (default)" : "Full autonomy"}
                  </button>
                ))}
              </div>
              <h3>Optional Gemini Brain</h3>
              <p className="mut">Paste your own Google AI Studio key for a pretrained LLM brain. It is stored only in this browser (localStorage <code>nuraxo_gemini_key</code>), sent as a header with command/agent requests, and never saved to the database. Without a key, agents run in deterministic mode.</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="password" value={key} placeholder="Gemini API key" aria-label="Gemini API key"
                  style={{ flex: 1, minWidth: 240, border: "1px solid var(--line)", borderRadius: 7, padding: "7px 10px" }}
                  onChange={(e) => setKey(e.target.value)}
                />
                <button className="btn primary sm" onClick={() => {
                  const v = key.trim();
                  if (v) localStorage.setItem("nuraxo_gemini_key", v); else localStorage.removeItem("nuraxo_gemini_key");
                  localStorage.removeItem("nuraxo-gemini-key");
                  toast(v ? "Gemini key saved in this browser only." : "Gemini key cleared.");
                }}>Save Key</button>
                <button className="btn sm" onClick={() => {
                  localStorage.removeItem("nuraxo_gemini_key"); localStorage.removeItem("nuraxo-gemini-key");
                  setKey(""); toast("Gemini key removed.");
                }}>Remove</button>
              </div>
            </div>
          ))}
          {section === "sharing" && (
            <SetupCrud title="Sharing Settings" resource="sharing-settings" rows={data.sharing ?? []} toast={toast} onChanged={load}
              columns={[["objectName", "Object"], ["access", "Default Access"]]}
              fields={[{ key: "objectName", label: "Object", required: true },
                { key: "access", label: "Default access", options: ["Private", "Public Read Only", "Public Read/Write", "Controlled by Parent"] }]} />
          )}
        </div>
      </div>
    </div>
  );
}
