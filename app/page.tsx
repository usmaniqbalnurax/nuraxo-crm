"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const AgentPanel = dynamic(() => import("@/components/AgentPanel"), { ssr: false });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
type AuthUser = { id: string; name: string; email: string; plan: string; company?: string | null; profile?: string | null };
type Limits = { maxAgents?: number; maxUsers?: number; clouds?: string[] };

const PAGE_SIZE = 12;

const APPS: Record<string, { color: string; cloud: string; desc: string; tabs: string[] }> = {
  Sales: { color: "#0066ff", cloud: "Sales", desc: "Leads, accounts, contacts, pipeline and forecasting.", tabs: ["home", "leads", "accounts", "contacts", "opportunities", "tasks", "reports", "agents", "command"] },
  Service: { color: "#b25e09", cloud: "Service", desc: "Cases, knowledge base, SLAs and customer satisfaction.", tabs: ["home", "cases", "knowledge", "accounts", "contacts", "reports", "agents", "command"] },
  Marketing: { color: "#ba0517", cloud: "Marketing", desc: "Campaigns, journeys, segments and performance analytics.", tabs: ["home", "campaigns", "journeys", "segments", "leads", "reports", "agents", "command"] },
  "Agent Studio": { color: "#6b3fa0", cloud: "Agents", desc: "Create, train and run autonomous agents across every cloud.", tabs: ["agents", "command", "approvals", "prompt-history", "home", "reports", "setup"] },
};
const TAB_LABEL: Record<string, string> = {
  home: "Home", command: "AI Command", leads: "Leads", accounts: "Accounts", contacts: "Contacts",
  opportunities: "Opportunities", cases: "Cases", knowledge: "Knowledge", campaigns: "Campaigns",
  journeys: "Journeys", segments: "Segments", tasks: "Tasks", reports: "Reports",
  agents: "Agents", setup: "Setup", plans: "Plans", "prompt-history": "Prompt History", approvals: "Approvals",
};
/** Which cloud each entity belongs to (for plan gating). */
const ENTITY_CLOUD: Record<string, string> = {
  leads: "Sales", accounts: "Sales", contacts: "Sales", opportunities: "Sales", tasks: "Sales",
  cases: "Service", knowledge: "Service",
  campaigns: "Marketing", journeys: "Marketing", segments: "Marketing",
};

type Field = [string, string, ("text" | "number" | "date" | "textarea" | string[])?];
type EntityCfg = { label: string; singular: string; icon: string; color: string; columns: [string, string][]; fields: Field[]; filterField?: string };

const ENTITIES: Record<string, EntityCfg> = {
  leads: { label: "Leads", singular: "Lead", icon: "🎯", color: "#0b827c", filterField: "status",
    columns: [["name", "Name"], ["company", "Company"], ["status", "Status"], ["rating", "Rating"], ["score", "Score"], ["ownerName", "Owner"]],
    fields: [["name", "Name"], ["company", "Company"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"], ["status", "Status", ["New", "Working", "Qualified", "Nurturing", "Converted"]], ["rating", "Rating", ["Hot", "Warm", "Cold"]], ["score", "Score", "number"], ["source", "Source"], ["industry", "Industry"], ["employees", "Employees", "number"], ["ownerName", "Owner"]] },
  accounts: { label: "Accounts", singular: "Account", icon: "🏢", color: "#7f4fc9", filterField: "type",
    columns: [["name", "Name"], ["industry", "Industry"], ["type", "Type"], ["revenue", "Revenue"], ["city", "City"], ["health", "Health"]],
    fields: [["name", "Name"], ["industry", "Industry"], ["type", "Type", ["Customer", "Prospect", "Partner"]], ["revenue", "Revenue", "number"], ["employees", "Employees", "number"], ["city", "City"], ["phone", "Phone"], ["health", "Health", ["Healthy", "Watch", "At Risk"]]] },
  contacts: { label: "Contacts", singular: "Contact", icon: "👤", color: "#0176d3",
    columns: [["name", "Name"], ["accountName", "Account"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"]],
    fields: [["name", "Name"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"]] },
  opportunities: { label: "Opportunities", singular: "Opportunity", icon: "💰", color: "#2e844a", filterField: "stage",
    columns: [["name", "Name"], ["accountName", "Account"], ["amount", "Amount"], ["stage", "Stage"], ["probability", "Prob. %"], ["closeDate", "Close Date"]],
    fields: [["name", "Name"], ["amount", "Amount", "number"], ["stage", "Stage", ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"]], ["probability", "Probability %", "number"], ["closeDate", "Close Date", "date"], ["type", "Type", ["New Business", "Expansion", "Renewal"]]] },
  cases: { label: "Cases", singular: "Case", icon: "🎧", color: "#b25e09", filterField: "status",
    columns: [["subject", "Subject"], ["accountName", "Account"], ["status", "Status"], ["priority", "Priority"], ["origin", "Origin"], ["slaHours", "SLA (h)"]],
    fields: [["subject", "Subject"], ["status", "Status", ["New", "Working", "Escalated", "Closed"]], ["priority", "Priority", ["Low", "Medium", "High", "Critical"]], ["origin", "Origin", ["Email", "Phone", "Web", "Chat"]], ["slaHours", "SLA Hours", "number"]] },
  campaigns: { label: "Campaigns", singular: "Campaign", icon: "📣", color: "#ba0517", filterField: "status",
    columns: [["name", "Name"], ["type", "Type"], ["status", "Status"], ["budget", "Budget"], ["leads", "Leads"], ["revenue", "Revenue"]],
    fields: [["name", "Name"], ["type", "Type", ["Email", "Webinar", "Paid Social", "Email Journey", "Event"]], ["status", "Status", ["Draft", "Planned", "Active", "Completed"]], ["budget", "Budget", "number"], ["startDate", "Start Date", "date"]] },
  tasks: { label: "Tasks", singular: "Task", icon: "✅", color: "#4bc076", filterField: "status",
    columns: [["subject", "Subject"], ["relatedName", "Related"], ["status", "Status"], ["priority", "Priority"], ["dueDate", "Due"]],
    fields: [["subject", "Subject"], ["relatedName", "Related To"], ["status", "Status", ["Not Started", "In Progress", "Completed"]], ["priority", "Priority", ["Low", "Medium", "High"]], ["dueDate", "Due Date", "date"]] },
  knowledge: { label: "Knowledge", singular: "Article", icon: "📚", color: "#014486", filterField: "category",
    columns: [["title", "Title"], ["category", "Category"], ["views", "Views"], ["helpful", "Helpful %"]],
    fields: [["title", "Title"], ["category", "Category"], ["body", "Body", "textarea"]] },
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
            <div className="mut small" style={{ marginBottom: 10 }}>{p.tagline}</div>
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
      <span className="n">N</span>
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
              <input type="password" required autoComplete="current-password" placeholder="Your password" value={login.password}
                onChange={(e) => setLogin({ ...login, password: e.target.value })} />
            </label>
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
              <label className="f"><span>Password</span>
                <input type="password" required autoComplete="new-password" placeholder="Choose a password" value={reg.password}
                  onChange={(e) => setReg({ ...reg, password: e.target.value })} />
              </label>
            </div>
            <div className="kpilabel" style={{ margin: "16px 0 8px" }}>Choose your plan</div>
            <PlanCards selected={reg.plan} onSelect={(name) => setReg({ ...reg, plan: name })} />
            <div className="authnote" style={{ marginBottom: 14 }}>No card is charged — plan selection only.</div>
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

function PlansView({ user, limits }: { user: AuthUser; limits: Limits | null }) {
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
          <p className="mut" style={{ marginBottom: 0 }}>No payment is taken here — this is plan selection only. To change plan, contact Nuraxtech and we will switch your workspace.</p>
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
  const [menuOpen, setMenuOpen] = useState(false);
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
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(p) });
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
  }, [showToast, signOutLocal]);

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
    setPage(1); setFilter(""); setQuery(""); setKanban(false);
    if (ENTITIES[view]) void loadList(view, "", "", 1);
    if (view === "home" || view === "reports") void loadDash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, auth]);

  // open record from the agent panel / global search
  useEffect(() => {
    const handler = (e: Event) => {
      const hit = (e as CustomEvent).detail as Row;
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
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen]);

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
        <select
          className="appbtn"
          value={app}
          aria-label="App Launcher"
          onChange={(e) => { setApp(e.target.value); setView(APPS[e.target.value].tabs[0]); }}
        >
          {Object.keys(APPS).map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <div className="searchbox">
          <input placeholder="Search leads, accounts, cases, agents…" value={search} onChange={(e) => onSearch(e.target.value)} aria-label="Global search" />
          {searchHits.length > 0 && (
            <div className="searchresults">
              {searchHits.map((h) => (
                <button key={`${h.type}-${h.id}`} onClick={() => { setSearch(""); setSearchHits([]); window.dispatchEvent(new CustomEvent("nuraxo:open", { detail: h })); }}>
                  <b>{h.code ?? ""}</b> {h.label} <span className="mut small">({h.type})</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="topactions">
          <button className="appbtn" onClick={() => setView("command")}>✦ AI Command</button>
          <button className="appbtn" onClick={() => { setApp("Agent Studio"); setView("approvals"); }}>
            ✓ Approvals{pendingApprovals ? ` (${pendingApprovals})` : ""}
          </button>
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
          : <Home dash={dash} app={app} user={user} go={setView} onNew={(e) => setEditing({ entity: e })} />)}
        {view === "reports" && <Reports dash={dash} />}
        {view === "plans" && <PlansView user={user} limits={limits} />}
        {view === "command" && <CommandCenter toast={showToast} refresh={() => { void loadDash(true); }} />}
        {view === "agents" && <AgentWorkspace toast={showToast} limits={limits} refresh={() => { void loadDash(true); }} />}
        {view === "approvals" && <Approvals toast={showToast} refresh={() => { void loadDash(true); }} />}
        {view === "setup" && <Setup toast={showToast} user={user} />}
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

/* ---------------- home (simple: 4 KPIs, tasks, activity, agents) ---------------- */
function Home({ dash, app, user, go, onNew }: {
  dash: Row; app: string; user: AuthUser; go: (v: string) => void; onNew: (entity: string) => void;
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
          <div className="grid g2" style={{ marginTop: 16 }}>
            <div className="card">
              <div className="chead"><h2>My Tasks</h2><span className="spacer" /><button className="btn sm" onClick={() => go("tasks")}>View all</button></div>
              <div className="cbody">
                {tasks.length === 0 && <div className="mut">No open tasks. Nice and clear.</div>}
                {tasks.map((t) => (
                  <div key={t.id} className="taskrow">
                    <span className="oi" style={{ background: "#4bc076" }}>✅</span>
                    <div style={{ flex: 1 }}>
                      <b>{t.subject}</b>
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
          <div className="card" style={{ marginTop: 16 }}>
            <div className="chead"><h2>Recent Activity</h2></div>
            <div className="cbody">
              {(dash.activities ?? []).slice(0, 5).map((a: Row) => (
                <div key={a.id} className="actrow">
                  <span className="oi" style={{ background: a.isAgent ? "#6b3fa0" : "#0066ff" }}>{a.isAgent ? "🦊" : "👤"}</span>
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

function Reports({ dash }: { dash: Row }) {
  if (!dash) return <div className="card"><div className="cbody"><div className="skeleton" /><div className="skeleton" /></div></div>;
  const section = (title: string, rows: Row[], label: (r: Row) => string, value: (r: Row) => number, money = false) => {
    const max = Math.max(...rows.map(value), 1);
    return (
      <div className="card">
        <div className="chead"><h2>{title}</h2></div>
        <div className="cbody">
          {rows.length === 0 && <div className="mut">No data yet.</div>}
          {rows.map((r, i) => (
            <div key={i} style={{ marginBottom: 11 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <b>{label(r)}</b><span className="mut">{money ? `$${value(r).toLocaleString()}` : value(r)}</span>
              </div>
              <div className="bar"><i style={{ width: `${(value(r) / max) * 100}%` }} /></div>
            </div>
          ))}
        </div>
      </div>
    );
  };
  const k = dash.kpis ?? {};
  return (
    <div>
      <div className="pagehead"><h1>Reports & Dashboards</h1><span className="sub">Live from your workspace data</span></div>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        {[
          ["Open Pipeline", `$${Number(k.pipeline ?? 0).toLocaleString()}`],
          ["Weighted Forecast", `$${Number(k.weighted ?? 0).toLocaleString()}`],
          ["Total Leads", String(k.leads ?? 0)],
          ["Open Tasks", String(k.openTasks ?? 0)],
        ].map(([label, value]) => (
          <div key={label} className="card"><div className="cbody"><div className="kpilabel">{label}</div><div className="kpi">{value}</div></div></div>
        ))}
      </div>
      <div className="grid g3">
        {section("Pipeline by Stage", dash.pipelineByStage ?? [], (r) => r.stage, (r) => r._sum?.amount ?? 0, true)}
        {section("Leads by Status", dash.leadsByStatus ?? [], (r) => r.status, (r) => r._count ?? 0)}
        {section("Open Cases by Priority", dash.casesByPriority ?? [], (r) => r.priority, (r) => r._count ?? 0)}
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
}) {
  const cfg = ENTITIES[props.entity];
  const [localQ, setLocalQ] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { setLocalQ(""); }, [props.entity]);
  const filterOptions = useMemo(() => {
    const f = cfg.fields.find(([k]) => k === cfg.filterField);
    return Array.isArray(f?.[2]) ? (f[2] as string[]) : [];
  }, [cfg]);
  const stages = ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"];
  const from = props.total === 0 ? 0 : (props.page - 1) * PAGE_SIZE + 1;
  const to = Math.min(props.page * PAGE_SIZE, props.total);
  const pages = Math.max(Math.ceil(props.total / PAGE_SIZE), 1);

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: cfg.color }}>{cfg.icon}</span>
        <div>
          <h1>{cfg.label}</h1>
          <div className="sub">{props.total} record{props.total === 1 ? "" : "s"}</div>
        </div>
        <span className="spacer" />
        {props.entity === "opportunities" && (
          <button className="btn" onClick={() => props.setKanban(!props.kanban)}>{props.kanban ? "List View" : "Kanban"}</button>
        )}
        {cfg.fields.length > 0 && <button className="btn primary" onClick={props.onNew}>New {cfg.singular}</button>}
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
        {cfg.filterField && filterOptions.length > 0 && (
          <select value={props.filter} onChange={(e) => props.onFilter(e.target.value)} aria-label={`Filter by ${cfg.filterField}`}>
            <option value="">All {cfg.filterField}</option>
            {filterOptions.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
      </div>

      {props.kanban && props.entity === "opportunities" ? (
        <div className="kanban">
          {stages.map((stage) => (
            <div key={stage} className="kcol">
              <h3>{stage}</h3>
              {props.rows.filter((r) => r.stage === stage).map((r) => (
                <div key={r.id} className="kcard">
                  <button className="rec" onClick={() => props.onOpen(r)}>{r.name}</button>
                  <div className="mut small">{r.account?.name} · {r.code}</div>
                  <b>${Number(r.amount).toLocaleString()}</b> <span className="mut small">{r.probability}%</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="card">
          <div className="tablewrap">
            <table>
              <thead>
                <tr>{cfg.columns.map(([k, label]) => <th key={k}>{label}</th>)}</tr>
              </thead>
              <tbody>
                {props.rows.map((row) => (
                  <tr key={row.id} className="row" onClick={() => props.onOpen(row)}>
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
            <span className="spacer" />
            <button className="btn sm" disabled={props.page <= 1 || props.loading} onClick={() => props.onPage(props.page - 1)}>← Prev</button>
            <span className="mut small">Page {props.page} of {pages}</span>
            <button className="btn sm" disabled={props.page >= pages || props.loading} onClick={() => props.onPage(props.page + 1)}>Next →</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- record drawer ---------------- */
function RecordDrawer({ record, onClose, onEdit, onDelete }: {
  record: Row; onClose: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const cfg = ENTITIES[record.entity];
  const [tab, setTab] = useState<"details" | "activity">("details");
  const [activity, setActivity] = useState<Row[] | null>(null);
  const skip = new Set(["id", "entity", "ownerId", "accountId", "contactId", "convertedAccountId", "convertedContactId"]);
  const entries = Object.entries(record).filter(([k, v]) => !skip.has(k) && v !== null && v !== undefined && typeof v !== "object");

  useEffect(() => {
    if (tab !== "activity" || activity !== null) return;
    const q = record.code ?? record.name ?? record.subject ?? "";
    void api(`/api/activities?q=${encodeURIComponent(q)}&limit=15`, {}, true)
      .then((j) => setActivity(j.data ?? []))
      .catch(() => setActivity([]));
  }, [tab, activity, record]);

  return (
    <>
      <div className="drawerback" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Record details">
        <div className="chead">
          <span className="oi lg" style={{ background: cfg?.color ?? "#0066ff" }}>{cfg?.icon ?? "•"}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 style={{ fontSize: 17 }}>{record.name ?? record.subject ?? record.title ?? record.code}</h2>
            <div className="mut small">{cfg?.singular}{record.code ? ` · ${record.code}` : ""}</div>
          </div>
          {cfg?.fields.length ? <button className="btn sm" onClick={onEdit}>Edit</button> : null}
          <button className="btn sm danger" onClick={onDelete}>Delete</button>
          <button className="btn sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="drawertabs">
          <button className={tab === "details" ? "active" : ""} onClick={() => setTab("details")}>Details</button>
          <button className={tab === "activity" ? "active" : ""} onClick={() => setTab("activity")}>Related / Activity</button>
        </div>
        <div className="drawerbody">
          {tab === "details" ? (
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
          ) : (
            <div>
              {activity === null && <><div className="skeleton" /><div className="skeleton" /></>}
              {activity !== null && activity.length === 0 && <div className="mut">No activity recorded for this record yet.</div>}
              {(activity ?? []).map((a) => (
                <div key={a.id} className="actrow">
                  <span className="oi" style={{ background: a.isAgent ? "#6b3fa0" : "#0066ff" }}>{a.isAgent ? "🦊" : "👤"}</span>
                  <div style={{ flex: 1 }}>
                    <b>{a.actorName}</b> {a.isAgent && <span className="pill purple">Agent</span>}
                    <div>{a.text}</div>
                    <div className="mut small">{new Date(a.createdAt).toLocaleString()}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}

function EditModal({ entity, initial, onClose, onSave }: { entity: string; initial: Row; onClose: () => void; onSave: (v: Row) => void }) {
  const cfg = ENTITIES[entity];
  const [values, setValues] = useState<Row>(() => {
    const v: Row = {};
    for (const [k, , type] of cfg.fields) {
      const raw = initial[k];
      v[k] = raw === null || raw === undefined ? (Array.isArray(type) ? type[0] : "") : /Date$/.test(k) ? String(raw).slice(0, 10) : raw;
    }
    return v;
  });
  return (
    <div className="modalback" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); onSave(values); }}>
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
                {Array.isArray(type) ? (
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
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary">Save</button>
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
    <div style={{ marginTop: 14 }}>
      <button className="btn sm" onClick={() => setOpen((o) => !o)}>
        {open ? "Hide" : "Optional Gemini brain"} {saved && <span className="pill green">key saved in this browser</span>}
      </button>
      {open && (
        <div style={{ marginTop: 10 }}>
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
            <button className="btn primary" disabled={busy} onClick={() => void run(prompt)}>{busy ? "Running…" : "Execute"}</button>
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
      <div className="card" style={{ marginTop: 16 }}>
        <div className="chead"><h2>Prompt History</h2></div>
        <div className="cbody">
          {history.length === 0 && <div className="mut">No prompts yet.</div>}
          {history.map((h) => (
            <div key={h.id} className="actrow">
              <div style={{ flex: 1 }}>
                <b>{h.prompt}</b> <span className="pill grey">{h.intent}</span> <span className={pillClass(h.status ?? "")}>{h.status}</span>
                <div className="mut small">{h.result}</div>
              </div>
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
  const [form, setForm] = useState({ name: "", cloud: "Sales Cloud", role: "", instructions: "" });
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
        ...form, autonomy: "Act with approval",
        role: form.role || "Custom agent",
        instructions: form.instructions || "Help the team across the CRM.",
      });
      toast(`Created agent ${json.data?.name ?? form.name} ✓ verified.`);
      setCreating(false);
      setForm({ name: "", cloud: "Sales Cloud", role: "", instructions: "" });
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
        <button className="btn" disabled={parallelBusy || agents.length === 0} onClick={() => void runAllParallel()}>
          {parallelBusy ? "Starting…" : "▶ Run All Parallel"}
        </button>
        <button className="btn primary" onClick={() => { setCreating((c) => !c); setCreateError(""); }}>New Agent</button>
      </div>

      {creating && (
        <div className="card" style={{ marginBottom: 16 }}>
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
            </div>
            <div style={{ marginTop: 12, display: "flex", gap: 8, justifyContent: "flex-end" }}>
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
                <span className="oi lg" style={{ background: selected.color ?? "#6b3fa0" }}>🦊</span>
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
                <button className="btn sm" onClick={() => void runSelfTest(selected)}>Self-Test</button>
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
                  <button className="btn primary" onClick={() => assignTask(selected)}>Assign Task</button>
                  <span className="mut small">Runs in the background — switch to another agent and assign a different task in parallel.</span>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                  <input
                    style={{ flex: 1, minWidth: 220, border: "1px solid var(--line)", borderRadius: 7, padding: "7px 10px" }}
                    placeholder={`Train ${selected.name}: type a rule it should learn…`}
                    value={trainText}
                    aria-label="Train agent"
                    onChange={(e) => setTrainText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") void train(selected); }}
                  />
                  <button className="btn" disabled={!trainText.trim()} onClick={() => void train(selected)}>Train</button>
                </div>
              </div>

              <div className="runlog">
                <div className="kpilabel" style={{ marginTop: 10 }}>Queue & run history {anyLive && <span className="pill green">live</span>}</div>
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

      <div style={{ marginTop: 20 }}>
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
        <div className="chead"><h2>Approvals Inbox</h2>{pending > 0 && <span className="pill amber">{pending} pending</span>}</div>
        <div className="cbody">
          {rows.length === 0 && <div className="mut">No approval requests.</div>}
          {rows.map((r) => (
            <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "9px 0", borderBottom: "1px solid var(--line-soft)", flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <b>{r.recordName}</b> <span className="pill grey">{r.actionType}</span>
                <div className="mut small">
                  {r.process?.name ?? "AI Command Center"} · requested by {r.requestedBy} · {new Date(r.createdAt).toLocaleString()}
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
  ["Administration", [["users", "Users"], ["profiles", "Profiles"], ["roles", "Roles"], ["groups", "Groups & Queues"], ["login", "Login History"], ["audit", "Setup Audit Trail"]]],
  ["Process Automation", [["flows", "Flows"], ["templates", "Email Templates"], ["approvalProcesses", "Approval Processes"], ["setupItems", "Rules & Labels"]]],
  ["Integrations", [["integrations", "Integrations Hub"], ["webtolead", "Web-to-Lead"], ["webtocase", "Web-to-Case"]]],
  ["Company & Security", [["company", "Company Information"], ["security", "Security & AI Autonomy"], ["sharing", "Sharing Settings"]]],
];

function Setup({ toast, user }: { toast: (t: string, e?: boolean) => void; user: AuthUser }) {
  const [data, setData] = useState<Row>(null);
  const [section, setSection] = useState("users");
  const [key, setKey] = useState("");
  const [webLead, setWebLead] = useState({ name: "", company: "", email: "" });
  const [webCase, setWebCase] = useState({ subject: "", email: "", priority: "Medium" });

  const load = useCallback(() => {
    void api("/api/setup", {}, true).then(setData).catch((e) => toast(errMsg(e, "Could not load setup"), true));
  }, [toast]);
  useEffect(() => { load(); setKey(geminiKey()); }, [load]);

  if (!data) return <div className="card"><div className="cbody"><div className="skeleton" /><div className="skeleton" /></div></div>;
  const setting = (k: string) => data.settings?.find((s: Row) => s.key === k)?.value ?? {};

  async function runFlow(flow: Row) {
    try {
      const json = await post(`/api/flows/${flow.id}/run`, { recordName: "Manual test run" });
      toast(`Flow ${flow.code} executed: ${(json.steps ?? []).join(" · ")}`);
      load();
    } catch (e) { toast(errMsg(e, "Flow run failed"), true); }
  }
  async function toggleIntegration(it: Row) {
    try {
      await patch(`/api/integrations/${it.id}`, { connected: !it.connected });
      toast(`${it.name} ${!it.connected ? "marked connected — sends stay simulated until real provider credentials are added" : "disconnected"}.`);
      load();
    } catch (e) { toast(errMsg(e, "Update failed"), true); }
  }
  async function setAutonomy(mode: string) {
    try {
      const json = await post("/api/command", { prompt: `set autonomy to ${mode}` });
      toast(json.result ?? "Autonomy updated.");
      load();
    } catch (e) { toast(errMsg(e, "Could not update autonomy"), true); }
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
    </div>
  );
  const card = (title: string, body: React.ReactNode) => (
    <div className="card"><div className="chead"><h2>{title}</h2></div><div className="cbody">{body}</div></div>
  );

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#444" }}>⚙</span>
        <div>
          <h1>Setup</h1>
          <div className="sub">Administration, automation, integrations and security for {user.company ?? "your workspace"}.</div>
        </div>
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
          {section === "users" && card("Users", table(
            ["Code", "Name", "Email", "Profile", "Role", "Title", "Status"],
            (data.users ?? []).map((u: Row) => [u.code, u.name, u.email, u.profile?.name ?? u.profile, u.role?.name, u.title, u.active === false ? "Inactive" : "Active"]),
            ["code", "name", "email", "profile", "role", "title", "status"],
          ))}
          {section === "profiles" && card("Profiles & Object Permissions", table(
            ["Code", "Profile", "Users", "Agent Create", "Agent Run", "Objects"],
            (data.profiles ?? []).map((p: Row) => [p.code, p.name, p._count?.users, p.agentCreate, p.agentRun, p.permissions?.length]),
            ["code", "name", "users", "agentCreate", "agentRun", "objects"],
          ))}
          {section === "roles" && card("Role Hierarchy", table(
            ["Code", "Role", "Reports To", "Users"],
            (data.roles ?? []).map((r: Row) => [r.code, r.name, r.parent?.name ?? "—", r._count?.users]),
            ["code", "name", "parent", "users"],
          ))}
          {section === "groups" && card("Public Groups & Queues", table(
            ["Name", "Type", "Description", "Members"],
            (data.groups ?? []).map((g: Row) => [g.name, g.type, g.description, (g.members ?? []).map((m: Row) => m.user?.name).join(", ")]),
            ["name", "type", "description", "members"],
          ))}
          {section === "login" && card("Login History", table(
            ["User", "When", "IP", "Status", "Browser"],
            (data.loginHistory ?? []).map((l: Row) => [l.userName, l.createdAt, l.ip, l.status, l.browser]),
            ["user", "createdAt", "ip", "status", "browser"],
          ))}
          {section === "audit" && card("Setup Audit Trail", table(
            ["When", "User", "Action"],
            (data.audit ?? []).map((a: Row) => [a.createdAt, a.actorName, a.action]),
            ["createdAt", "actorName", "action"],
          ))}
          {section === "flows" && (
            <div className="grid" style={{ gap: 16 }}>
              {(data.flows ?? []).map((f: Row) => (
                <div key={f.id} className="card">
                  <div className="chead">
                    <h2>{f.name}</h2>
                    <span className="pill grey">{f.code}</span>
                    <span className={pillClass(f.status)}>{f.status}</span>
                    <span className="mut small">{f.type} · {f.objectName} · v{f.version} · {f.runsCount} runs{f.schedule ? ` · ${f.schedule}` : ""}</span>
                    <span className="spacer" />
                    <button className="btn primary sm" onClick={() => void runFlow(f)}>▶ Run Flow</button>
                  </div>
                  <div className="cbody">
                    <div className="flowsteps">
                      {(f.elements ?? []).map((el: Row, i: number) => (
                        <span key={el.id ?? i} style={{ display: "contents" }}>
                          {i > 0 && <span className="farrow">→</span>}
                          <span className="fnode"><span className="pill">{el.type}</span><br /><b>{el.label}</b></span>
                        </span>
                      ))}
                    </div>
                    {f.runs?.[0] && <div className="mut small" style={{ marginTop: 8 }}>Last run: {f.runs[0].detail}</div>}
                  </div>
                </div>
              ))}
              {(data.flows ?? []).length === 0 && <div className="card"><div className="empty">No flows yet.</div></div>}
            </div>
          )}
          {section === "templates" && card("Email & WhatsApp Templates", table(
            ["Code", "Name", "Channel", "Subject"],
            (data.templates ?? []).map((t: Row) => [t.code, t.name, t.channel, t.subject ?? "—"]),
            ["code", "name", "channel", "subject"],
          ))}
          {section === "approvalProcesses" && card("Approval Processes", table(
            ["Code", "Process", "Object", "Approver", "Active"],
            (data.approvalProcesses ?? []).map((a: Row) => [a.code, a.name, a.objectName, a.approverName, a.active]),
            ["code", "name", "objectName", "approverName", "active"],
          ))}
          {section === "setupItems" && card("Workflow / Escalation / Duplicate Rules, Labels, Layouts", table(
            ["Category", "Name", "Description", "Value"],
            (data.setupItems ?? []).map((s: Row) => [s.category, s.name, s.description, s.members]),
            ["category", "name", "description", "members"],
          ))}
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
                    <div className="mut small">{it._count?.events ?? 0} event(s) logged. Sends are simulated until real provider credentials are connected — nothing is actually sent. Secrets are never stored in the database.</div>
                    <button className="btn sm primary" style={{ marginTop: 10 }} onClick={() => void toggleIntegration(it)}>
                      {it.connected ? "Disconnect" : "Connect"}
                    </button>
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
                <label className="f"><span>Email</span><input value={webLead.email} onChange={(e) => setWebLead({ ...webLead, email: e.target.value })} /></label>
              </div>
              <button
                className="btn primary" style={{ marginTop: 12 }}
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
                <label className="f"><span>Email</span><input value={webCase.email} onChange={(e) => setWebCase({ ...webCase, email: e.target.value })} /></label>
                <label className="f"><span>Priority</span>
                  <select value={webCase.priority} onChange={(e) => setWebCase({ ...webCase, priority: e.target.value })}>
                    {["Low", "Medium", "High", "Critical"].map((p) => <option key={p}>{p}</option>)}
                  </select>
                </label>
              </div>
              <button
                className="btn primary" style={{ marginTop: 12 }}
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
          {section === "company" && card("Company Information", (
            <div className="formgrid">
              <div><div className="kpilabel">Company</div><div>{user.company ?? "—"}</div></div>
              <div><div className="kpilabel">Plan</div><div><span className="planbadge">{user.plan}</span></div></div>
              {Object.entries(setting("company")).map(([k, v]) => (
                <div key={k}><div className="kpilabel">{k}</div><div>{String(v)}</div></div>
              ))}
              <div><div className="kpilabel">Slogan</div><div>Innovate. Build. Elevate.</div></div>
              <div><div className="kpilabel">Database</div><div>PostgreSQL via Prisma ORM</div></div>
            </div>
          ))}
          {section === "security" && card("Security & AI Autonomy", (
            <div>
              <div className="formgrid">
                {Object.entries(setting("security")).map(([k, v]) => (
                  <div key={k}><div className="kpilabel">{k}</div><div>{String(v)}</div></div>
                ))}
              </div>
              <h3>AI Autonomy Mode</h3>
              <p className="mut">Current: <b>{data.autonomy}</b>. Sensitive actions (like deletes) require approval unless set to Full.</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {["suggest", "sensitive", "full"].map((m) => (
                  <button key={m} className={`btn sm${data.autonomy === m ? " primary" : ""}`} onClick={() => void setAutonomy(m)}>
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
          {section === "sharing" && card("Sharing Settings", table(
            ["Object", "Default Access"],
            (data.sharing ?? []).map((s: Row) => [s.objectName, s.access]),
            ["objectName", "access"],
          ))}
        </div>
      </div>
    </div>
  );
}
