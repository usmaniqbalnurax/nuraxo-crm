"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const AgentPanel = dynamic(() => import("@/components/AgentPanel"), { ssr: false });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

const APPS: Record<string, { color: string; desc: string; tabs: string[] }> = {
  Sales: { color: "#0066ff", desc: "Leads, accounts, contacts, pipeline and forecasting.", tabs: ["home", "command", "leads", "accounts", "contacts", "opportunities", "tasks", "reports", "agents"] },
  Service: { color: "#b25e09", desc: "Cases, knowledge base, SLAs and customer satisfaction.", tabs: ["home", "command", "cases", "knowledge", "accounts", "contacts", "reports", "agents"] },
  Marketing: { color: "#ba0517", desc: "Campaigns, journeys, segments and performance analytics.", tabs: ["home", "command", "campaigns", "journeys", "segments", "leads", "reports", "agents"] },
  "Agent Studio": { color: "#6b3fa0", desc: "Create, train and run autonomous agents across every cloud.", tabs: ["command", "agents", "prompt-history", "approvals", "home", "leads", "cases", "campaigns", "reports", "setup"] },
};
const TAB_LABEL: Record<string, string> = {
  home: "Home", command: "AI Command", leads: "Leads", accounts: "Accounts", contacts: "Contacts",
  opportunities: "Opportunities", cases: "Cases", knowledge: "Knowledge", campaigns: "Campaigns",
  journeys: "Journeys", segments: "Segments", tasks: "Tasks", reports: "Reports & Dashboards",
  agents: "Agents", setup: "Setup", "prompt-history": "Prompt History", approvals: "Approvals",
};

type Field = [string, string, ("text" | "number" | "date" | "textarea" | string[])?];
type EntityCfg = { label: string; singular: string; icon: string; color: string; columns: [string, string][]; fields: Field[]; filterField?: string };

const ENTITIES: Record<string, EntityCfg> = {
  leads: { label: "Leads", singular: "Lead", icon: "🎯", color: "#0b827c", filterField: "status",
    columns: [["code", "Lead"], ["name", "Name"], ["company", "Company"], ["status", "Status"], ["rating", "Rating"], ["score", "Score"], ["ownerName", "Owner"]],
    fields: [["name", "Name"], ["company", "Company"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"], ["status", "Status", ["New", "Working", "Qualified", "Nurturing", "Converted"]], ["rating", "Rating", ["Hot", "Warm", "Cold"]], ["score", "Score", "number"], ["source", "Source"], ["industry", "Industry"], ["employees", "Employees", "number"], ["ownerName", "Owner"]] },
  accounts: { label: "Accounts", singular: "Account", icon: "🏢", color: "#7f4fc9", filterField: "type",
    columns: [["code", "Account"], ["name", "Name"], ["industry", "Industry"], ["type", "Type"], ["revenue", "Revenue"], ["city", "City"], ["health", "Health"]],
    fields: [["name", "Name"], ["industry", "Industry"], ["type", "Type", ["Customer", "Prospect", "Partner"]], ["revenue", "Revenue", "number"], ["employees", "Employees", "number"], ["city", "City"], ["phone", "Phone"], ["health", "Health", ["Healthy", "Watch", "At Risk"]]] },
  contacts: { label: "Contacts", singular: "Contact", icon: "👤", color: "#0176d3",
    columns: [["code", "Contact"], ["name", "Name"], ["accountName", "Account"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"]],
    fields: [["name", "Name"], ["title", "Title"], ["email", "Email"], ["phone", "Phone"]] },
  opportunities: { label: "Opportunities", singular: "Opportunity", icon: "💰", color: "#2e844a", filterField: "stage",
    columns: [["code", "Opportunity"], ["name", "Name"], ["accountName", "Account"], ["amount", "Amount"], ["stage", "Stage"], ["probability", "Prob. %"], ["closeDate", "Close Date"]],
    fields: [["name", "Name"], ["amount", "Amount", "number"], ["stage", "Stage", ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"]], ["probability", "Probability %", "number"], ["closeDate", "Close Date", "date"], ["type", "Type", ["New Business", "Expansion", "Renewal"]]] },
  cases: { label: "Cases", singular: "Case", icon: "🎧", color: "#b25e09", filterField: "status",
    columns: [["code", "Case"], ["subject", "Subject"], ["accountName", "Account"], ["status", "Status"], ["priority", "Priority"], ["origin", "Origin"], ["slaHours", "SLA (h)"]],
    fields: [["subject", "Subject"], ["status", "Status", ["New", "Working", "Escalated", "Closed"]], ["priority", "Priority", ["Low", "Medium", "High", "Critical"]], ["origin", "Origin", ["Email", "Phone", "Web", "Chat"]], ["slaHours", "SLA Hours", "number"]] },
  campaigns: { label: "Campaigns", singular: "Campaign", icon: "📣", color: "#ba0517", filterField: "status",
    columns: [["code", "Campaign"], ["name", "Name"], ["type", "Type"], ["status", "Status"], ["budget", "Budget"], ["leads", "Leads"], ["revenue", "Revenue"]],
    fields: [["name", "Name"], ["type", "Type", ["Email", "Webinar", "Paid Social", "Email Journey", "Event"]], ["status", "Status", ["Draft", "Planned", "Active", "Completed"]], ["budget", "Budget", "number"], ["startDate", "Start Date", "date"]] },
  tasks: { label: "Tasks", singular: "Task", icon: "✅", color: "#4bc076", filterField: "status",
    columns: [["code", "Task"], ["subject", "Subject"], ["relatedName", "Related"], ["status", "Status"], ["priority", "Priority"], ["dueDate", "Due"]],
    fields: [["subject", "Subject"], ["relatedName", "Related To"], ["status", "Status", ["Not Started", "In Progress", "Completed"]], ["priority", "Priority", ["Low", "Medium", "High"]], ["dueDate", "Due Date", "date"]] },
  knowledge: { label: "Knowledge", singular: "Article", icon: "📚", color: "#014486", filterField: "category",
    columns: [["code", "Article"], ["title", "Title"], ["category", "Category"], ["views", "Views"], ["helpful", "Helpful %"]],
    fields: [["title", "Title"], ["category", "Category"], ["body", "Body", "textarea"]] },
  segments: { label: "Segments", singular: "Segment", icon: "🧩", color: "#0176d3",
    columns: [["code", "Segment"], ["name", "Name"], ["criteria", "Criteria"], ["members", "Members"]],
    fields: [["name", "Name"], ["criteria", "Criteria"], ["members", "Members", "number"]] },
  journeys: { label: "Journeys", singular: "Journey", icon: "🛤️", color: "#0b827c", filterField: "status",
    columns: [["name", "Journey"], ["status", "Status"], ["entry", "Entry"], ["stats", "Stats"]],
    fields: [["name", "Name"], ["status", "Status", ["Draft", "Active", "Paused"]], ["entry", "Entry Source"], ["stats", "Stats"]] },
  "prompt-history": { label: "Prompt History", singular: "Prompt", icon: "🕘", color: "#014486", filterField: "status",
    columns: [["prompt", "Prompt"], ["intent", "Intent"], ["status", "Status"], ["result", "Result"], ["createdAt", "When"]],
    fields: [] },
};

// --- tiny client cache: instant tab switches, revalidated in background ---
const cache = new Map<string, { data: Row; ts: number }>();
const TTL = 15_000;
async function api(path: string, opts: RequestInit = {}, fresh = false): Promise<Row> {
  const isGet = !opts.method || opts.method === "GET";
  if (isGet && !fresh) {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.ts < TTL) return hit.data;
  }
  const res = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  if (isGet) cache.set(path, { data: json, ts: Date.now() });
  else cache.clear();
  return json;
}
const post = (path: string, body: Row) => api(path, { method: "POST", body: JSON.stringify(body) });
const patch = (path: string, body: Row) => api(path, { method: "PATCH", body: JSON.stringify(body) });

function fmt(key: string, v: Row): string {
  if (v === null || v === undefined || v === "") return "—";
  if (key === "amount" || key === "revenue" || key === "budget") return `$${Number(v).toLocaleString()}`;
  if (/Date$|At$/.test(key)) return new Date(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}
function pillClass(v: string): string {
  if (["Hot", "Critical", "At Risk", "Escalated", "Closed Lost"].includes(v)) return "pill red";
  if (["Active", "Healthy", "Closed Won", "Completed", "Approved", "Converted"].includes(v)) return "pill green";
  if (["Warm", "High", "Watch", "Working", "Pending", "Negotiation", "Proposal"].includes(v)) return "pill amber";
  if (["New", "Discovery", "Draft", "Planned"].includes(v)) return "pill";
  return "pill grey";
}
const isPill = (k: string) => ["status", "rating", "priority", "health", "stage", "type"].includes(k);

export default function Page() {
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
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((text: string, error = false) => {
    setToast({ text, error });
    setTimeout(() => setToast(null), 4200);
  }, []);

  const loadDash = useCallback(async (fresh = false) => {
    try { setDash(await api("/api/dashboard", {}, fresh)); } catch { /* keep shell */ }
  }, []);

  const loadList = useCallback(async (entity: string, q = query, f = filter, p = page, fresh = false) => {
    const cfg = ENTITIES[entity];
    if (!cfg) return;
    setLoading(true);
    const params = new URLSearchParams({ limit: "50", page: String(p) });
    if (q) params.set("q", q);
    if (f && cfg.filterField) params.set(cfg.filterField, f);
    try {
      const json = await api(`/api/${entity}?${params}`, {}, fresh);
      setRows(json.data ?? []);
      setTotal(json.total ?? json.count ?? 0);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Load failed", true);
    } finally {
      setLoading(false);
    }
  }, [query, filter, page, showToast]);

  // initial load + idle prefetch of the main clouds for instant tab switches
  useEffect(() => {
    void loadDash();
    const idle = (window as Row).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 600));
    idle(() => {
      for (const e of ["leads", "accounts", "opportunities", "cases", "campaigns", "tasks", "agents"]) {
        void api(`/api/${e}?limit=50&page=1`).catch(() => undefined);
      }
    });
    const density = localStorage.getItem("nuraxo-density");
    if (density === "comfortable") document.documentElement.className = "density-comfortable";
  }, [loadDash]);

  useEffect(() => {
    setPage(1); setFilter(""); setQuery("");
    if (ENTITIES[view]) void loadList(view, "", "", 1);
    if (view === "home" || view === "reports") void loadDash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // open record from the agent panel / global search
  useEffect(() => {
    const handler = (e: Event) => {
      const hit = (e as CustomEvent).detail as Row;
      if (hit?.type && ENTITIES[hit.type]) {
        setView(hit.type);
        void api(`/api/${hit.type}/${hit.id}`, {}, true).then((j) => setRecord({ entity: hit.type, ...j.data })).catch(() => undefined);
      }
    };
    window.addEventListener("nuraxo:open", handler);
    return () => window.removeEventListener("nuraxo:open", handler);
  }, []);

  function onSearch(v: string) {
    setSearch(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (!v.trim()) { setSearchHits([]); return; }
    searchTimer.current = setTimeout(() => {
      void api(`/api/search?q=${encodeURIComponent(v)}`, {}, true).then((j) => setSearchHits(j.data ?? [])).catch(() => setSearchHits([]));
    }, 220);
  }

  async function saveRecord(entity: string, values: Row, id?: string) {
    // optimistic: reflect immediately, then confirm with the server read-back
    if (id) setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...values } : r)));
    try {
      const json = id ? await patch(`/api/${entity}/${id}`, values) : await post(`/api/${entity}`, values);
      showToast(`${ENTITIES[entity].singular} ${json.data.code ?? ""} saved to PostgreSQL${json.verified ? " ✓ verified" : ""}.`);
      setEditing(null);
      void loadList(entity, query, filter, page, true);
      void loadDash(true);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Save failed", true);
      void loadList(entity, query, filter, page, true);
    }
  }

  async function deleteRecord(entity: string, row: Row) {
    if (!confirm(`Delete ${row.code ?? row.name ?? "this record"}?`)) return;
    setRows((rs) => rs.filter((r) => r.id !== row.id)); // optimistic
    setRecord(null);
    try {
      await api(`/api/${entity}/${row.id}`, { method: "DELETE" });
      showToast(`Deleted ${row.code ?? ""} ✓ verified in database.`);
      void loadDash(true);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Delete failed", true);
      void loadList(entity, query, filter, page, true);
    }
  }

  const tabs = APPS[app].tabs;
  const pendingApprovals = dash?.kpis?.pendingApprovals ?? 0;

  return (
    <div>
      <header className="topbar">
        <div className="logo">
          <span className="n">N</span>
          <span>NURAXO CRM<small>Innovate. Build. Elevate.</small></span>
        </div>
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
          <button
            className="avatar" title="Usman Iqbal — click to toggle density"
            onClick={() => {
              const comfortable = document.documentElement.className !== "density-comfortable";
              document.documentElement.className = comfortable ? "density-comfortable" : "density-compact";
              localStorage.setItem("nuraxo-density", comfortable ? "comfortable" : "compact");
            }}
          >UI</button>
        </div>
      </header>

      <nav className="tabbar" aria-label="Cloud tabs">
        {tabs.map((t) => (
          <button key={t} className={view === t ? "active" : ""} onClick={() => setView(t)}>{TAB_LABEL[t] ?? t}</button>
        ))}
        <span className="spacer" />
        <button onClick={() => setView("setup")}>⚙ Setup</button>
      </nav>

      <main className="main">
        {view === "home" && <Home dash={dash} app={app} go={setView} />}
        {view === "reports" && <Reports dash={dash} />}
        {view === "command" && <CommandCenter toast={showToast} refresh={() => { void loadDash(true); }} />}
        {view === "agents" && <Agents toast={showToast} refresh={() => { void loadDash(true); }} />}
        {view === "approvals" && <Approvals toast={showToast} refresh={() => { void loadDash(true); }} />}
        {view === "setup" && <Setup toast={showToast} />}
        {ENTITIES[view] && (
          <EntityList
            entity={view} rows={rows} total={total} loading={loading}
            query={query} filter={filter} page={page} kanban={kanban}
            setKanban={setKanban}
            onQuery={(q) => { setQuery(q); setPage(1); void loadList(view, q, filter, 1); }}
            onFilter={(f) => { setFilter(f); setPage(1); void loadList(view, query, f, 1); }}
            onPage={(p) => { setPage(p); void loadList(view, query, filter, p); }}
            onNew={() => setEditing({ entity: view })}
            onOpen={(row) => setRecord({ entity: view, ...row })}
          />
        )}
      </main>

      {record && (
        <RecordModal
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

function Home({ dash, app, go }: { dash: Row; app: string; go: (v: string) => void }) {
  const k = dash?.kpis;
  const cards: [string, string, string][] = k
    ? [
        ["Hot Leads", String(k.hotLeads), "leads"],
        ["Open Pipeline", `$${Number(k.pipeline).toLocaleString()}`, "opportunities"],
        ["Weighted Forecast", `$${Number(k.weighted).toLocaleString()}`, "reports"],
        ["Open Cases", String(k.openCases), "cases"],
        ["Critical Cases", String(k.criticalCases), "cases"],
        ["Active Campaigns", String(k.activeCampaigns), "campaigns"],
        ["Open Tasks", String(k.openTasks), "tasks"],
        ["Active Agents", String(k.agents), "agents"],
      ]
    : [];
  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: APPS[app].color }}>🦊</span>
        <div>
          <h1>{app} Cloud Home</h1>
          <div className="sub">{APPS[app].desc} All data lives in PostgreSQL.</div>
        </div>
        <span className="spacer" />
        <button className="btn primary" onClick={() => go("command")}>✦ AI Command Center</button>
        <button className="btn" onClick={() => go("agents")}>⬢ Mission Control</button>
      </div>
      {!k ? (
        <div className="card"><div className="cbody"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div></div>
      ) : (
        <>
          <div className="grid g4">
            {cards.map(([label, value, target]) => (
              <button key={label} className="card" style={{ textAlign: "left", padding: 0 }} onClick={() => go(target)}>
                <div className="cbody">
                  <div className="kpilabel">{label}</div>
                  <div className="kpi">{value}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="grid g2" style={{ marginTop: 12 }}>
            <div className="card">
              <div className="chead"><h2>Pipeline by Stage</h2></div>
              <div className="cbody">
                {(dash.pipelineByStage ?? []).map((s: Row) => {
                  const max = Math.max(...dash.pipelineByStage.map((x: Row) => x._sum.amount ?? 0), 1);
                  return (
                    <div key={s.stage} style={{ marginBottom: 9 }}>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <b>{s.stage}</b><span className="mut">${Number(s._sum.amount ?? 0).toLocaleString()} · {s._count}</span>
                      </div>
                      <div className="bar"><i style={{ width: `${((s._sum.amount ?? 0) / max) * 100}%` }} /></div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="card">
              <div className="chead"><h2>Recent Activity</h2></div>
              <div className="cbody">
                {(dash.activities ?? []).map((a: Row) => (
                  <div key={a.id} style={{ padding: "7px 0", borderBottom: "1px solid #f0efed" }}>
                    <b>{a.actorName}</b> {a.isAgent && <span className="pill purple">Agent</span>}
                    <div>{a.text}</div>
                    <div className="mut small">{a.relatedName ?? ""} · {new Date(a.createdAt).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Reports({ dash }: { dash: Row }) {
  if (!dash) return <div className="card"><div className="cbody"><div className="skeleton" /><div className="skeleton" /></div></div>;
  const section = (title: string, rows: Row[], label: (r: Row) => string, value: (r: Row) => number, money = false) => {
    const max = Math.max(...rows.map(value), 1);
    return (
      <div className="card">
        <div className="chead"><h2>{title}</h2></div>
        <div className="cbody">
          {rows.map((r, i) => (
            <div key={i} style={{ marginBottom: 9 }}>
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
  return (
    <div>
      <div className="pagehead"><h1>Reports & Dashboards</h1><span className="sub">Live from PostgreSQL</span></div>
      <div className="grid g3">
        {section("Pipeline by Stage", dash.pipelineByStage ?? [], (r) => r.stage, (r) => r._sum.amount ?? 0, true)}
        {section("Leads by Status", dash.leadsByStatus ?? [], (r) => r.status, (r) => r._count)}
        {section("Open Cases by Priority", dash.casesByPriority ?? [], (r) => r.priority, (r) => r._count)}
      </div>
    </div>
  );
}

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
  const [localQ, setLocalQ] = useState(props.query);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterOptions = useMemo(() => {
    const f = cfg.fields.find(([k]) => k === cfg.filterField);
    return Array.isArray(f?.[2]) ? (f[2] as string[]) : [];
  }, [cfg]);
  const stages = ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"];

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: cfg.color }}>{cfg.icon}</span>
        <div>
          <h1>{cfg.label}</h1>
          <div className="sub">{props.total} record(s) in PostgreSQL</div>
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
          <select value={props.filter} onChange={(e) => props.onFilter(e.target.value)} aria-label="Filter">
            <option value="">All {cfg.filterField}</option>
            {filterOptions.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
        <span className="spacer" />
        <button className="btn sm" disabled={props.page <= 1} onClick={() => props.onPage(props.page - 1)}>← Prev</button>
        <span className="mut small">Page {props.page}</span>
        <button className="btn sm" disabled={props.rows.length < 50} onClick={() => props.onPage(props.page + 1)}>Next →</button>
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
                  <tr key={row.id} className="row">
                    {cfg.columns.map(([k], i) => {
                      const v = cellValue(row, k);
                      return (
                        <td key={k}>
                          {i === 0 ? (
                            <button className="rec" onClick={() => props.onOpen(row)}>{fmt(k, v)}</button>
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
            {!props.loading && props.rows.length === 0 && <div className="empty">No records match. Create the first {cfg.singular.toLowerCase()}.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function RecordModal({ record, onClose, onEdit, onDelete }: { record: Row; onClose: () => void; onEdit: () => void; onDelete: () => void }) {
  const cfg = ENTITIES[record.entity];
  const skip = new Set(["id", "entity", "ownerId", "accountId", "contactId", "convertedAccountId", "convertedContactId"]);
  const entries = Object.entries(record).filter(([k, v]) => !skip.has(k) && v !== null && typeof v !== "object");
  return (
    <div className="modalback" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Record details">
        <div className="chead">
          <span className="oi lg" style={{ background: cfg?.color ?? "#0066ff" }}>{cfg?.icon ?? "•"}</span>
          <div>
            <h2>{record.name ?? record.subject ?? record.title ?? record.code}</h2>
            <div className="mut small">{cfg?.singular} · {record.code ?? ""} · stored in PostgreSQL</div>
          </div>
          <span className="spacer" />
          {cfg?.fields.length ? <button className="btn sm" onClick={onEdit}>Edit</button> : null}
          <button className="btn sm danger" onClick={onDelete}>Delete</button>
          <button className="btn sm" onClick={onClose}>✕</button>
        </div>
        <div className="cbody">
          <div className="formgrid">
            {entries.map(([k, v]) => (
              <div key={k}>
                <div className="kpilabel">{k.replace(/([A-Z])/g, " $1")}</div>
                <div>{isPill(k) ? <span className={pillClass(String(v))}>{String(v)}</span> : fmt(k, v)}</div>
              </div>
            ))}
            {record.account?.name && <div><div className="kpilabel">Account</div><div>{record.account.name}</div></div>}
            {record.owner?.name && <div><div className="kpilabel">Owner</div><div>{record.owner.name}</div></div>}
            {Array.isArray(record.steps) && (
              <div className="wide">
                <div className="kpilabel">Journey Steps</div>
                <div className="flowsteps">
                  {record.steps.map((s: Row, i: number) => (
                    <span key={s.id} style={{ display: "contents" }}>
                      {i > 0 && <span className="farrow">→</span>}
                      <span className="fnode"><span className="pill">{s.type}</span><br /><b>{s.label}</b></span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function EditModal({ entity, initial, onClose, onSave }: { entity: string; initial: Row; onClose: () => void; onSave: (v: Row) => void }) {
  const cfg = ENTITIES[entity];
  const [values, setValues] = useState<Row>(() => {
    const v: Row = {};
    for (const [k] of cfg.fields) {
      const raw = initial[k];
      v[k] = raw === null || raw === undefined ? "" : /Date$/.test(k) ? String(raw).slice(0, 10) : raw;
    }
    return v;
  });
  return (
    <div className="modalback" onClick={onClose}>
      <form
        className="modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); onSave(values); }}
      >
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
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary">Save to Database</button>
          </div>
        </div>
      </form>
    </div>
  );
}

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
      toast(e instanceof Error ? e.message : "Command failed", true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#6b3fa0" }}>✦</span>
        <div>
          <h1>AI Command Center</h1>
          <div className="sub">Prompt-based CRM operations, executed server-side against PostgreSQL with read-back verification.</div>
        </div>
      </div>
      <div className="card">
        <div className="cbody">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              style={{ flex: 1, minWidth: 260, border: "1px solid var(--line)", borderRadius: 8, padding: "9px 11px" }}
              placeholder='Try: "Qualify hot leads" or "Create lead Sara Ali at Ali Textiles"'
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void run(prompt); }}
              aria-label="AI command prompt"
            />
            <select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent" style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "8px" }}>
              <option value="auto">Auto-route agent</option>
              {agents.map((a) => <option key={a.id} value={a.code}>{a.name}</option>)}
            </select>
            <button className="btn primary" disabled={busy} onClick={() => void run(prompt)}>{busy ? "Running…" : "Execute"}</button>
          </div>
          <div className="chips" style={{ border: 0, padding: "10px 0 0" }}>
            {COMMAND_EXAMPLES.map((ex) => (
              <button key={ex} className="chip" onClick={() => { setPrompt(ex); void run(ex); }}>{ex}</button>
            ))}
          </div>
          {result && (
            <div style={{ marginTop: 14, background: "#f6faff", border: "1px solid #cfe3ff", borderRadius: 9, padding: 13 }}>
              <span className={result.status === "awaiting_approval" ? "pill amber" : "pill green"}>{result.status}</span>{" "}
              <span className="pill purple">{result.intent}</span>
              <p style={{ margin: "9px 0" }}>{result.result}</p>
              <div className="mut small">Plan: {(result.plan ?? []).join(" → ")}</div>
              <div className="mut small">Verification: {JSON.stringify(result.verification)}</div>
            </div>
          )}
        </div>
      </div>
      <div className="card" style={{ marginTop: 12 }}>
        <div className="chead"><h2>Prompt History</h2></div>
        <div className="cbody">
          {history.length === 0 && <div className="mut">No prompts yet.</div>}
          {history.map((h) => (
            <div key={h.id} style={{ padding: "7px 0", borderBottom: "1px solid #f0efed" }}>
              <b>{h.prompt}</b> <span className="pill grey">{h.intent}</span> <span className="pill">{h.status}</span>
              <div className="mut small">{h.result}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Agents({ toast, refresh }: { toast: (t: string, e?: boolean) => void; refresh: () => void }) {
  const [agents, setAgents] = useState<Row[]>([]);
  const [runs, setRuns] = useState<Row[]>([]);
  const [tasks, setTasks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", cloud: "Sales Cloud", role: "", instructions: "" });

  const load = useCallback(async () => {
    const [a, r] = await Promise.all([
      api("/api/agents?limit=50", {}, true),
      api("/api/agent-runs?limit=12", {}, true).catch(() => ({ data: [] })),
    ]);
    setAgents(a.data ?? []);
    setRuns(r.data ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function runOne(agent: Row) {
    const task = tasks[agent.id]?.trim() || defaultTask(agent);
    setBusy(agent.id);
    // optimistic status
    setAgents((as) => as.map((a) => (a.id === agent.id ? { ...a, status: "working" } : a)));
    try {
      const json = await post("/api/agents/run", { agent: agent.code, task });
      toast(`${agent.name}: ${json.data.output}`);
      await load();
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Run failed", true);
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function runAllParallel() {
    setBusy("all");
    try {
      const items = agents.filter((a) => a.enabled).map((a) => ({ agent: a.code, task: tasks[a.id]?.trim() || defaultTask(a) }));
      const json = await post("/api/agents/run-parallel", { items });
      toast(`${json.data.length} agents ran in parallel in ${json.durationMs}ms. All results saved to PostgreSQL.`);
      await load();
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Parallel run failed", true);
    } finally {
      setBusy(null);
    }
  }

  async function createAgent() {
    if (!form.name.trim()) return;
    try {
      const json = await post("/api/agents", { ...form, autonomy: "Act with approval", role: form.role || "Custom agent", instructions: form.instructions || "Help the team across the CRM." });
      toast(`Created agent ${json.data.name} (${json.data.code}) ✓ verified.`);
      setCreating(false);
      setForm({ name: "", cloud: "Sales Cloud", role: "", instructions: "" });
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Create failed", true);
    }
  }

  async function train(agent: Row) {
    const rule = prompt(`Train ${agent.name} — type a rule it should learn:`);
    if (!rule?.trim()) return;
    try {
      const json = await post("/api/command", { prompt: `Train ${agent.name}: ${rule}` });
      toast(json.result);
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Training failed", true);
    }
  }

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#6b3fa0" }}>⬢</span>
        <div>
          <h1>Agent Studio — Mission Control</h1>
          <div className="sub">{agents.length} agents stored in PostgreSQL. Run them one by one or all in parallel.</div>
        </div>
        <span className="spacer" />
        <button className="btn" disabled={busy !== null} onClick={() => void runAllParallel()}>
          {busy === "all" ? "Running in parallel…" : "▶ Run All in Parallel"}
        </button>
        <button className="btn primary" onClick={() => setCreating(!creating)}>New Agent</button>
      </div>

      {creating && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="chead"><h2>Create Agent</h2></div>
          <div className="cbody">
            <div className="formgrid">
              <label className="f"><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Onboarding Agent" /></label>
              <label className="f"><span>Cloud</span>
                <select value={form.cloud} onChange={(e) => setForm({ ...form, cloud: e.target.value })}>
                  {["Sales Cloud", "Service Cloud", "Marketing Cloud"].map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="f"><span>Role</span><input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} /></label>
              <label className="f"><span>Instructions</span><input value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} /></label>
            </div>
            <div style={{ marginTop: 10, textAlign: "right" }}>
              <button className="btn primary" onClick={() => void createAgent()}>Create in Database</button>
            </div>
          </div>
        </div>
      )}

      <div className="grid g3">
        {agents.map((a) => (
          <div key={a.id} className="card">
            <div className="cbody">
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <span className="oi lg" style={{ background: a.color }}>🦊</span>
                <div style={{ flex: 1 }}>
                  <b>{a.name}</b> <span className="mut small">{a.code}</span>
                  <div className="mut small">{a.cloud} · {a.role}</div>
                  <span className={a.status === "working" ? "pill amber" : "pill green"}>{a.status}</span>{" "}
                  <span className="pill grey">{a.autonomy}</span>{" "}
                  <span className="pill">{a.tasksDone} tasks done</span>
                </div>
              </div>
              <p className="mut" style={{ lineHeight: 1.5 }}>{a.instructions}</p>
              <div className="small">
                <b>Tools:</b> {(a.tools ?? []).map((t: Row) => t.name).join(", ")}
              </div>
              <div className="small" style={{ marginTop: 5 }}>
                <b>Training:</b> {(a.rules ?? []).map((r: Row) => r.text).join(" ")}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 11 }}>
                <input
                  style={{ flex: 1, border: "1px solid var(--line)", borderRadius: 6, padding: "6px 8px" }}
                  placeholder={defaultTask(a)}
                  value={tasks[a.id] ?? ""}
                  onChange={(e) => setTasks({ ...tasks, [a.id]: e.target.value })}
                  aria-label={`Task for ${a.name}`}
                />
                <button className="btn primary sm" disabled={busy !== null} onClick={() => void runOne(a)}>
                  {busy === a.id ? "Working…" : "Run"}
                </button>
                <button className="btn sm" onClick={() => void train(a)}>Train</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <div className="chead"><h2>Recent Agent Runs</h2></div>
        <div className="cbody">
          {runs.length === 0 && <div className="mut">No runs yet. Run an agent above.</div>}
          {runs.map((r) => (
            <div key={r.id} style={{ padding: "7px 0", borderBottom: "1px solid #f0efed" }}>
              <b>{r.agent?.name}</b> <span className="pill">{r.status}</span> <span className="mut small">{new Date(r.startedAt).toLocaleString()}</span>
              <div>{r.task}</div>
              <div className="mut small">{r.output}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function defaultTask(agent: Row): string {
  if (agent.cloud?.includes("Service")) return "Triage urgent cases";
  if (agent.cloud?.includes("Marketing")) return "Campaign performance report";
  if (/qualif/i.test(agent.name)) return "Qualify hot leads";
  return "Forecast the pipeline";
}

function Approvals({ toast, refresh }: { toast: (t: string, e?: boolean) => void; refresh: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const load = useCallback(() => {
    void api("/api/approvals?limit=50", {}, true).then((j) => setRows(j.data ?? [])).catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  async function decide(row: Row, approve: boolean) {
    setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, status: approve ? "Approved" : "Rejected" } : r))); // optimistic
    try {
      const json = await post(`/api/approvals/${row.id}/decide`, { approve });
      toast(json.execution);
      load();
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Decision failed", true);
      load();
    }
  }

  return (
    <div>
      <div className="pagehead">
        <span className="oi lg" style={{ background: "#ba0517" }}>✓</span>
        <div>
          <h1>Approvals Inbox</h1>
          <div className="sub">Sensitive agent actions wait here for a human decision.</div>
        </div>
      </div>
      <div className="card">
        <div className="cbody">
          {rows.length === 0 && <div className="mut">No approval requests.</div>}
          {rows.map((r) => (
            <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "9px 0", borderBottom: "1px solid #f0efed", flexWrap: "wrap" }}>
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

const SETUP_SECTIONS: [string, [string, string][]][] = [
  ["Administration", [["users", "Users"], ["profiles", "Profiles"], ["roles", "Roles"], ["groups", "Groups & Queues"], ["login", "Login History"], ["audit", "Setup Audit Trail"]]],
  ["Process Automation", [["flows", "Flows"], ["templates", "Email Templates"], ["approvalProcesses", "Approval Processes"], ["setupItems", "Rules & Labels"]]],
  ["Integrations", [["integrations", "Integrations Hub"], ["webtolead", "Web-to-Lead"], ["webtocase", "Web-to-Case"]]],
  ["Company & Security", [["company", "Company Information"], ["security", "Security & AI Autonomy"], ["sharing", "Sharing Settings"]]],
];

function Setup({ toast }: { toast: (t: string, e?: boolean) => void }) {
  const [data, setData] = useState<Row>(null);
  const [section, setSection] = useState("users");
  const [geminiKey, setGeminiKey] = useState("");
  const [webLead, setWebLead] = useState({ name: "", company: "", email: "" });
  const [webCase, setWebCase] = useState({ subject: "", email: "", priority: "Medium" });

  const load = useCallback(() => {
    void api("/api/setup", {}, true).then(setData).catch((e) => toast(e.message, true));
  }, [toast]);
  useEffect(() => {
    load();
    setGeminiKey(localStorage.getItem("nuraxo-gemini-key") ?? "");
  }, [load]);

  if (!data) return <div className="card"><div className="cbody"><div className="skeleton" /><div className="skeleton" /></div></div>;
  const setting = (key: string) => data.settings?.find((s: Row) => s.key === key)?.value ?? {};

  async function runFlow(flow: Row) {
    try {
      const json = await post(`/api/flows/${flow.id}/run`, { recordName: "Manual test run" });
      toast(`Flow ${flow.code} executed: ${json.steps.join(" · ")}`);
      load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Flow run failed", true);
    }
  }
  async function toggleIntegration(it: Row) {
    try {
      await patch(`/api/integrations/${it.id}`, { connected: !it.connected });
      toast(`${it.name} ${!it.connected ? "marked connected (add real credentials in the provider to send)" : "disconnected"}.`);
      load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Update failed", true);
    }
  }
  async function setAutonomy(mode: string) {
    const json = await post("/api/command", { prompt: `set autonomy to ${mode}` });
    toast(json.result);
    load();
  }

  const table = (heads: string[], rows: Row[][], keys: string[]) => (
    <div className="tablewrap">
      <table>
        <thead><tr>{heads.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="row">{keys.map((k, j) => <td key={k}>{j === 0 ? <b>{fmt(k, r[j])}</b> : isPill(k) && r[j] ? <span className={pillClass(String(r[j]))}>{String(r[j])}</span> : fmt(k, r[j])}</td>)}</tr>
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
          <div className="sub">Administration, automation, integrations and security — all backed by PostgreSQL.</div>
        </div>
      </div>
      <div className="setupgrid">
        <div className="setupnav">
          {SETUP_SECTIONS.map(([group, items]) => (
            <div key={group}>
              <div className="grp">{group}</div>
              {items.map(([key, label]) => (
                <button key={key} className={section === key ? "active" : ""} onClick={() => setSection(key)}>{label}</button>
              ))}
            </div>
          ))}
        </div>
        <div>
          {section === "users" && card("Users", table(
            ["Code", "Name", "Email", "Profile", "Role", "Title", "Active"],
            data.users.map((u: Row) => [u.code, u.name, u.email, u.profile?.name, u.role?.name, u.title, u.active ? "Active" : "Inactive"]),
            ["code", "name", "email", "profile", "role", "title", "status"],
          ))}
          {section === "profiles" && card("Profiles & Object Permissions", table(
            ["Code", "Profile", "Users", "Agent Create", "Agent Run", "Objects"],
            data.profiles.map((p: Row) => [p.code, p.name, p._count.users, p.agentCreate, p.agentRun, p.permissions.length]),
            ["code", "name", "users", "agentCreate", "agentRun", "objects"],
          ))}
          {section === "roles" && card("Role Hierarchy", table(
            ["Code", "Role", "Reports To", "Users"],
            data.roles.map((r: Row) => [r.code, r.name, r.parent?.name ?? "—", r._count.users]),
            ["code", "name", "parent", "users"],
          ))}
          {section === "groups" && card("Public Groups & Queues", table(
            ["Name", "Type", "Description", "Members"],
            data.groups.map((g: Row) => [g.name, g.type, g.description, g.members.map((m: Row) => m.user.name).join(", ")]),
            ["name", "type", "description", "members"],
          ))}
          {section === "login" && card("Login History", table(
            ["User", "When", "IP", "Status", "Browser"],
            data.loginHistory.map((l: Row) => [l.userName, l.createdAt, l.ip, l.status, l.browser]),
            ["user", "createdAt", "ip", "status", "browser"],
          ))}
          {section === "audit" && card("Setup Audit Trail", table(
            ["When", "User", "Action"],
            data.audit.map((a: Row) => [a.createdAt, a.actorName, a.action]),
            ["createdAt", "actorName", "action"],
          ))}
          {section === "flows" && (
            <div className="grid" style={{ gap: 12 }}>
              {data.flows.map((f: Row) => (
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
                      {f.elements.map((el: Row, i: number) => (
                        <span key={el.id} style={{ display: "contents" }}>
                          {i > 0 && <span className="farrow">→</span>}
                          <span className="fnode"><span className="pill">{el.type}</span><br /><b>{el.label}</b></span>
                        </span>
                      ))}
                    </div>
                    {f.runs?.[0] && <div className="mut small" style={{ marginTop: 8 }}>Last run: {f.runs[0].detail}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
          {section === "templates" && card("Email & WhatsApp Templates", table(
            ["Code", "Name", "Channel", "Subject"],
            data.templates.map((t: Row) => [t.code, t.name, t.channel, t.subject ?? "—"]),
            ["code", "name", "channel", "subject"],
          ))}
          {section === "approvalProcesses" && card("Approval Processes", table(
            ["Code", "Process", "Object", "Approver", "Active"],
            data.approvalProcesses.map((a: Row) => [a.code, a.name, a.objectName, a.approverName, a.active]),
            ["code", "name", "objectName", "approverName", "active"],
          ))}
          {section === "setupItems" && card("Workflow / Escalation / Duplicate Rules, Labels, Layouts", table(
            ["Category", "Name", "Description", "Value"],
            data.setupItems.map((s: Row) => [s.category, s.name, s.description, s.members]),
            ["category", "name", "description", "members"],
          ))}
          {section === "integrations" && (
            <div className="grid g3">
              {data.integrations.map((it: Row) => (
                <div key={it.id} className="card">
                  <div className="cbody">
                    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <span className="oi lg" style={{ background: it.color }}>⬢</span>
                      <div>
                        <b>{it.name}</b>
                        <div><span className={it.connected ? "pill green" : "pill grey"}>{it.connected ? "Connected" : "Not connected"}</span></div>
                      </div>
                    </div>
                    <p className="mut" style={{ lineHeight: 1.5 }}>{it.description}</p>
                    <div className="mut small">{it._count.events} event(s) logged. Secrets are never stored in the database.</div>
                    <button className="btn sm primary" style={{ marginTop: 9 }} onClick={() => void toggleIntegration(it)}>
                      {it.connected ? "Disconnect" : "Connect"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {section === "webtolead" && card("Web-to-Lead", (
            <div>
              <p className="mut">Website forms POST to <code>/api/web-to-lead</code> and a Lead is created in PostgreSQL instantly. Test it here:</p>
              <div className="formgrid">
                <label className="f"><span>Name</span><input value={webLead.name} onChange={(e) => setWebLead({ ...webLead, name: e.target.value })} /></label>
                <label className="f"><span>Company</span><input value={webLead.company} onChange={(e) => setWebLead({ ...webLead, company: e.target.value })} /></label>
                <label className="f"><span>Email</span><input value={webLead.email} onChange={(e) => setWebLead({ ...webLead, email: e.target.value })} /></label>
              </div>
              <button
                className="btn primary" style={{ marginTop: 11 }}
                onClick={async () => {
                  try {
                    const json = await post("/api/web-to-lead", webLead);
                    toast(`Web lead created: ${json.data.code} ${json.data.name} ✓ verified in database.`);
                    setWebLead({ name: "", company: "", email: "" });
                  } catch (e) { toast(e instanceof Error ? e.message : "Failed", true); }
                }}
              >Submit Test Lead</button>
              <pre className="mut small" style={{ background: "#fafaf9", padding: 11, borderRadius: 8, overflow: "auto" }}>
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
              <p className="mut">Support forms POST to <code>/api/web-to-case</code> and a Case is created in PostgreSQL instantly. Test it here:</p>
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
                className="btn primary" style={{ marginTop: 11 }}
                onClick={async () => {
                  try {
                    const json = await post("/api/web-to-case", webCase);
                    toast(`Web case created: ${json.data.code} ✓ verified in database.`);
                    setWebCase({ subject: "", email: "", priority: "Medium" });
                  } catch (e) { toast(e instanceof Error ? e.message : "Failed", true); }
                }}
              >Submit Test Case</button>
            </div>
          ))}
          {section === "company" && card("Company Information", (
            <div className="formgrid">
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
              <p className="mut">Paste your own Google AI Studio key. It is stored only in this browser (localStorage), never in the database or code.</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="password" value={geminiKey} placeholder="Gemini API key"
                  style={{ flex: 1, minWidth: 240, border: "1px solid var(--line)", borderRadius: 6, padding: "7px 9px" }}
                  onChange={(e) => setGeminiKey(e.target.value)}
                />
                <button className="btn primary sm" onClick={() => { localStorage.setItem("nuraxo-gemini-key", geminiKey.trim()); toast(geminiKey.trim() ? "Gemini key saved in this browser only." : "Gemini key cleared."); }}>Save Key</button>
                <button className="btn sm" onClick={() => { localStorage.removeItem("nuraxo-gemini-key"); setGeminiKey(""); toast("Gemini key removed."); }}>Remove</button>
              </div>
            </div>
          ))}
          {section === "sharing" && card("Sharing Settings", table(
            ["Object", "Default Access"],
            data.sharing.map((s: Row) => [s.objectName, s.access]),
            ["objectName", "access"],
          ))}
        </div>
      </div>
    </div>
  );
}
