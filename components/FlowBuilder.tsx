"use client";
import { useEffect, useMemo, useRef, useState } from "react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
type El = { key: string; type: string; label: string; config: Row };
type Resource = { name: string; kind: string };

/**
 * Salesforce Flow Builder-style editor for Nuraxo CRM flows:
 * Manager toolbox (resources + elements) on the left, a vertical canvas
 * with Start / elements / connectors with "+" add buttons / End in the
 * centre, an element configuration panel on the right, and a button bar
 * with Undo/Redo, Run, Debug, Save and Activate/Deactivate.
 *
 * Start and End are implicit (derived from the flow's type/object/trigger)
 * and are never saved as elements. The canvas is linear: a Decision shows
 * its outcome labels as pills under the element instead of branching paths.
 * Resources are builder-local state in this version; Assignment variables
 * persist inside the element config.
 */

const OBJECTS = ["Lead", "Account", "Contact", "Opportunity", "Case", "Campaign", "Task"];
const FLOW_TYPES = ["Record-Triggered", "Screen", "Scheduled", "Autolaunched"];
const TRIGGERS = ["created", "updated", "created or updated", "screen", "scheduled"];

type Meta = { icon: string; color: string; group: string; desc: string };
const CATALOG: { group: string; items: { type: string; icon: string; color: string; desc: string }[] }[] = [
  {
    group: "Interaction",
    items: [
      { type: "Screen", icon: "▭", color: "#0176d3", desc: "Show a screen to the user" },
      { type: "Action", icon: "⚡", color: "#c2398f", desc: "Call an action" },
      { type: "Subflow", icon: "⧉", color: "#7f4fc9", desc: "Run another flow" },
    ],
  },
  {
    group: "Logic",
    items: [
      { type: "Assignment", icon: "=", color: "#7f4fc9", desc: "Set variable values" },
      { type: "Decision", icon: "◆", color: "#dd7a01", desc: "Branch on conditions" },
      { type: "Loop", icon: "↻", color: "#0b827c", desc: "Iterate over a collection" },
      { type: "Collection Sort", icon: "⇅", color: "#0b827c", desc: "Sort a collection" },
      { type: "Collection Filter", icon: "▽", color: "#0b827c", desc: "Filter a collection" },
    ],
  },
  {
    group: "Data",
    items: [
      { type: "Get Records", icon: "⬇", color: "#2e844a", desc: "Find records" },
      { type: "Create Records", icon: "＋", color: "#0176d3", desc: "Create records" },
      { type: "Update Records", icon: "✎", color: "#2e844a", desc: "Update records" },
      { type: "Delete Records", icon: "✕", color: "#ba0517", desc: "Delete records" },
    ],
  },
  {
    group: "Actions",
    items: [
      { type: "Create Task", icon: "☑", color: "#4bc076", desc: "Create a follow-up task" },
      { type: "Send Email", icon: "✉", color: "#c2398f", desc: "Send an email (logged until connected)" },
      { type: "Send WhatsApp", icon: "☎", color: "#25a244", desc: "Send a WhatsApp message (logged until connected)" },
      { type: "Run Agent Task", icon: "✦", color: "#6b3fa0", desc: "Delegate to a Nuraxo agent" },
      { type: "Make Webhook", icon: "⇄", color: "#5a6b85", desc: "Notify a Make.com scenario" },
      { type: "Wait", icon: "◷", color: "#5a6b85", desc: "Pause for a duration" },
    ],
  },
];
const META: Record<string, Meta> = { Start: { icon: "▶", color: "#2e844a", group: "Interaction", desc: "" }, End: { icon: "■", color: "#706e6b", group: "Interaction", desc: "" } };
for (const g of CATALOG) for (const it of g.items) META[it.type] = { icon: it.icon, color: it.color, group: g.group, desc: it.desc };
const metaOf = (type: string): Meta => META[type] ?? { icon: "●", color: "#5a6b85", group: "Actions", desc: "" };

function defaultConfig(type: string, objectName: string): Row {
  switch (type) {
    case "Decision": return { condition: "", outcomes: ["Yes", "No"] };
    case "Assignment": return { variable: "", value: "" };
    case "Screen": return { title: "", body: "" };
    case "Action": return { action: "" };
    case "Subflow": return { flow: "" };
    case "Loop": return { collection: "" };
    case "Collection Sort": return { collection: "", sortBy: "" };
    case "Collection Filter": return { collection: "", condition: "" };
    case "Get Records": case "Create Records": case "Update Records": case "Delete Records":
      return { object: objectName || "Lead", condition: "" };
    case "Create Task": return { subject: "" };
    case "Send Email": case "Send WhatsApp": return { template: "", message: "" };
    case "Run Agent Task": return { agent: "" };
    case "Make Webhook": return { url: "" };
    case "Wait": return { duration: "" };
    default: return {};
  }
}

async function api(path: string, opts: RequestInit = {}): Promise<Row> {
  const res = await fetch(path, {
    credentials: "same-origin",
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? json.message ?? `Request failed (${res.status})`);
  return json;
}
const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

let keySeq = 0;
const nextKey = () => `el-${++keySeq}-${Date.now()}`;

export default function FlowBuilder({
  flow,
  onClose,
  toast,
  onChanged,
}: {
  flow: Row;
  onClose: () => void;
  toast: (t: string, e?: boolean) => void;
  onChanged: () => void;
}) {
  const initial: El[] = useMemo(
    () =>
      (Array.isArray(flow.elements) ? flow.elements : [])
        .filter((e: Row) => e.type !== "Start" && e.type !== "End")
        .map((e: Row) => ({ key: e.id ?? nextKey(), type: e.type, label: e.label, config: e.config ?? {} })),
    [flow],
  );
  const [elements, setElements] = useState<El[]>(initial);
  const [name, setName] = useState<string>(flow.name ?? "");
  const [type, setType] = useState<string>(flow.type ?? "Record-Triggered");
  const [objectName, setObjectName] = useState<string>(flow.objectName ?? "");
  const [trigger, setTrigger] = useState<string>(flow.trigger ?? "");
  const [schedule, setSchedule] = useState<string>(flow.schedule ?? "");
  const [status, setStatus] = useState<string>(flow.status ?? "Draft");
  const [version, setVersion] = useState<number>(flow.version ?? 1);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState("");
  const [toolSearch, setToolSearch] = useState("");
  const [addAt, setAddAt] = useState<number | null>(null);
  const [menuSearch, setMenuSearch] = useState("");
  const [resources, setResources] = useState<Resource[]>(() => {
    const out: Resource[] = [];
    if (flow.objectName) out.push({ name: "$Record", kind: `${flow.objectName} record` });
    for (const e of initial) {
      const v = e.config?.variable;
      if (v && !out.some((r) => r.name === v)) out.push({ name: String(v), kind: "Variable" });
    }
    return out;
  });
  const [resForm, setResForm] = useState<Resource | null>(null);
  const [debug, setDebug] = useState<{ title: string; steps: string[]; note?: string } | null>(null);
  const [highlight, setHighlight] = useState(-1);

  // Simple undo/redo over snapshots of elements + flow properties.
  type Snap = { elements: El[]; name: string; type: string; objectName: string; trigger: string; schedule: string };
  const [undoStack, setUndoStack] = useState<Snap[]>([]);
  const [redoStack, setRedoStack] = useState<Snap[]>([]);
  const snapshot = (): Snap => ({ elements, name, type, objectName, trigger, schedule });
  const applySnap = (s: Snap) => {
    setElements(s.elements); setName(s.name); setType(s.type);
    setObjectName(s.objectName); setTrigger(s.trigger); setSchedule(s.schedule);
    setDirty(true);
  };
  const pushHistory = () => { setUndoStack((u) => [...u.slice(-49), snapshot()]); setRedoStack([]); };
  const undo = () => {
    const prev = undoStack[undoStack.length - 1];
    if (!prev) return;
    setRedoStack((r) => [...r, snapshot()]);
    setUndoStack((u) => u.slice(0, -1));
    applySnap(prev);
  };
  const redo = () => {
    const next = redoStack[redoStack.length - 1];
    if (!next) return;
    setUndoStack((u) => [...u, snapshot()]);
    setRedoStack((r) => r.slice(0, -1));
    applySnap(next);
  };
  // One history entry per field-editing session (focus -> blur).
  const editing = useRef(false);
  const editProps = {
    onFocus: () => { if (!editing.current) { editing.current = true; pushHistory(); } },
    onBlur: () => { editing.current = false; },
  };

  // Step the highlight through the canvas while debug results are shown.
  useEffect(() => {
    if (!debug || elements.length === 0) { setHighlight(-1); return; }
    setHighlight(0);
    const t = setInterval(() => setHighlight((h) => (h + 1 >= elements.length ? h : h + 1)), 650);
    return () => clearInterval(t);
  }, [debug, elements.length]);

  const startLabel =
    type === "Screen"
      ? "Start — Screen Flow"
      : type === "Scheduled"
        ? `Start — ${schedule || "Scheduled"}`
        : objectName
          ? `Start — ${objectName} ${trigger ? trigger[0].toUpperCase() + trigger.slice(1) : "Created"}`
          : "Start";

  const sel = elements.find((e) => e.key === selected) ?? null;

  const updateEl = (key: string, patch: Partial<El>) => {
    setElements((els) => els.map((e) => (e.key === key ? { ...e, ...patch } : e)));
    setDirty(true);
  };
  const updateConfig = (key: string, patch: Row) => {
    setElements((els) => els.map((e) => (e.key === key ? { ...e, config: { ...e.config, ...patch } } : e)));
    setDirty(true);
  };
  const addElement = (elType: string, at: number) => {
    pushHistory();
    const el: El = { key: nextKey(), type: elType, label: elType, config: defaultConfig(elType, objectName) };
    setElements((els) => [...els.slice(0, at), el, ...els.slice(at)]);
    setSelected(el.key);
    setAddAt(null);
    setMenuSearch("");
    setDirty(true);
  };
  const deleteElement = (key: string) => {
    pushHistory();
    setElements((els) => els.filter((e) => e.key !== key));
    setSelected(null);
    setDirty(true);
  };
  const selectAndScroll = (key: string) => {
    setSelected(key);
    document.getElementById(`fb-el-${key}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  async function save(): Promise<boolean> {
    setBusy("save");
    try {
      const json = await api(`/api/flows/${flow.id}/elements`, {
        method: "PUT",
        body: JSON.stringify({
          elements: elements.map((e) => ({ type: e.type, label: e.label.trim() || e.type, config: e.config ?? {} })),
        }),
      });
      await api(`/api/flows/${flow.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim() || flow.name, type, objectName, trigger, schedule }),
      });
      const newVersion = json.data?.version ?? version + 1;
      setVersion(newVersion);
      setDirty(false);
      toast(`Flow saved as version ${newVersion} ✓`);
      onChanged();
      return true;
    } catch (e) {
      toast(errMsg(e, "Could not save flow"), true);
      return false;
    } finally {
      setBusy("");
    }
  }

  async function toggleActivate() {
    if (dirty && !(await save())) return;
    const next = status === "Active" ? "Draft" : "Active";
    setBusy("activate");
    try {
      await api(`/api/flows/${flow.id}`, { method: "PATCH", body: JSON.stringify({ status: next }) });
      setStatus(next);
      toast(next === "Active" ? `Flow activated (version ${version}) ✓` : "Flow deactivated (Draft) ✓");
      onChanged();
    } catch (e) {
      toast(errMsg(e, "Could not update flow status"), true);
    } finally {
      setBusy("");
    }
  }

  async function run(isDebug: boolean) {
    if (!isDebug && status !== "Active") {
      toast("Activate the flow before running it — Draft flows can't run. Use Debug to test.", true);
      return;
    }
    if (dirty) {
      toast("Save first — Run and Debug execute the saved version of the flow.", true);
      return;
    }
    setBusy(isDebug ? "debug" : "run");
    try {
      const json = await api(`/api/flows/${flow.id}/run`, {
        method: "POST",
        body: JSON.stringify(isDebug ? { debug: true, recordName: "Debug run" } : { recordName: "Manual run" }),
      });
      setDebug({
        title: isDebug ? "Debug results" : "Run results",
        steps: json.steps ?? [],
        note: isDebug
          ? "Debug executes the saved flow exactly like Run and records a flow run — there is no separate sandbox."
          : undefined,
      });
      toast(isDebug ? "Debug run completed ✓" : "Flow executed ✓");
      onChanged();
    } catch (e) {
      toast(errMsg(e, "Flow run failed"), true);
    } finally {
      setBusy("");
    }
  }

  const close = () => {
    if (dirty && !window.confirm("You have unsaved changes. Close the Flow Builder without saving?")) return;
    onClose();
  };

  const q = toolSearch.trim().toLowerCase();
  const shownResources = resources.filter((r) => !q || r.name.toLowerCase().includes(q) || r.kind.toLowerCase().includes(q));
  const shownElements = elements.filter((e) => !q || e.label.toLowerCase().includes(q) || e.type.toLowerCase().includes(q));
  const mq = menuSearch.trim().toLowerCase();

  const connector = (at: number) => (
    <div className="fb-addwrap" key={`conn-${at}`}>
      <div className="fb-connector" />
      <button
        type="button"
        className="fb-add"
        title="Add element"
        aria-label="Add element"
        onClick={() => { setAddAt(addAt === at ? null : at); setMenuSearch(""); }}
      >
        +
      </button>
      {addAt === at && (
        <div className="fb-menu">
          <div className="fb-search">
            <input
              autoFocus
              placeholder="Search elements…"
              value={menuSearch}
              onChange={(e) => setMenuSearch(e.target.value)}
            />
          </div>
          {CATALOG.map((g) => {
            const items = g.items.filter((it) => !mq || it.type.toLowerCase().includes(mq));
            if (items.length === 0) return null;
            return (
              <div key={g.group}>
                <div className="mut small" style={{ fontWeight: 700, padding: "4px 8px 2px" }}>{g.group}</div>
                {items.map((it) => (
                  <button key={it.type} type="button" className="fb-elitem" onClick={() => addElement(it.type, at)}>
                    <span className="fb-el-icon" style={{ background: it.color }}>{it.icon}</span>
                    <span>
                      {it.type}
                      <span className="mut small" style={{ display: "block" }}>{it.desc}</span>
                    </span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const field = (label: string, control: React.ReactNode, wide = false) => (
    <label className={`f${wide ? " wide" : ""}`}>
      <span>{label}</span>
      {control}
    </label>
  );
  const textIn = (value: string, onChange: (v: string) => void, placeholder = "") => (
    <input value={value} placeholder={placeholder} {...editProps} onChange={(e) => onChange(e.target.value)} />
  );
  const areaIn = (value: string, onChange: (v: string) => void, placeholder = "") => (
    <textarea rows={3} value={value} placeholder={placeholder} {...editProps} onChange={(e) => onChange(e.target.value)} />
  );
  const objectSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} {...editProps} onChange={(e) => onChange(e.target.value)}>
      <option value="">— Select object —</option>
      {OBJECTS.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );

  const configFields = (el: El) => {
    const c = el.config ?? {};
    const set = (patch: Row) => updateConfig(el.key, patch);
    switch (el.type) {
      case "Decision":
        return (<>
          {field("Condition", textIn(c.condition ?? "", (v) => set({ condition: v }), "e.g. Score ≥ 75"), true)}
          {field("Outcomes (comma-separated)", textIn((c.outcomes ?? ["Yes", "No"]).join(", "), (v) => set({ outcomes: v.split(",").map((s: string) => s.trim()).filter(Boolean) })), true)}
          <p className="mut small wide">The canvas is linear, so outcomes show as labels under the Decision; elements below it run in order.</p>
        </>);
      case "Assignment":
        return (<>
          {field("Variable", textIn(c.variable ?? "", (v) => set({ variable: v }), "e.g. leadRating"))}
          {field("Value", textIn(c.value ?? "", (v) => set({ value: v }), "e.g. Hot"))}
        </>);
      case "Screen":
        return (<>
          {field("Screen title", textIn(c.title ?? "", (v) => set({ title: v })), true)}
          {field("Screen body", areaIn(c.body ?? "", (v) => set({ body: v })), true)}
        </>);
      case "Action":
        return field("Action name", textIn(c.action ?? "", (v) => set({ action: v }), "e.g. Send custom notification"), true);
      case "Subflow":
        return field("Flow", textIn(c.flow ?? "", (v) => set({ flow: v }), "Flow name or code, e.g. FL-1"), true);
      case "Loop":
        return field("Collection variable", textIn(c.collection ?? "", (v) => set({ collection: v })), true);
      case "Collection Sort":
        return (<>
          {field("Collection variable", textIn(c.collection ?? "", (v) => set({ collection: v })))}
          {field("Sort by", textIn(c.sortBy ?? "", (v) => set({ sortBy: v })))}
        </>);
      case "Collection Filter":
        return (<>
          {field("Collection variable", textIn(c.collection ?? "", (v) => set({ collection: v })))}
          {field("Condition", textIn(c.condition ?? "", (v) => set({ condition: v })))}
        </>);
      case "Get Records": case "Create Records": case "Update Records": case "Delete Records":
        return (<>
          {field("Object", objectSelect(c.object ?? "", (v) => set({ object: v })))}
          {field("Condition / field values", textIn(c.condition ?? "", (v) => set({ condition: v }), el.type === "Get Records" ? "e.g. Rating = Hot" : "e.g. Status = Working"))}
          {el.type === "Create Records" && field("Subject (Task only)", textIn(c.subject ?? "", (v) => set({ subject: v })), true)}
        </>);
      case "Create Task":
        return field("Subject", textIn(c.subject ?? "", (v) => set({ subject: v }), "e.g. Follow-up call"), true);
      case "Send Email": case "Send WhatsApp":
        return (<>
          {field("Template", textIn(c.template ?? "", (v) => set({ template: v }), "Template name"))}
          {field("Message", areaIn(c.message ?? "", (v) => set({ message: v })), true)}
          <p className="mut small wide">Logged only until the integration is connected with real credentials.</p>
        </>);
      case "Run Agent Task":
        return field("Agent", textIn(c.agent ?? "", (v) => set({ agent: v })), true);
      case "Make Webhook":
        return field("Webhook / scenario", textIn(c.url ?? "", (v) => set({ url: v })), true);
      case "Wait":
        return field("Duration", textIn(c.duration ?? "", (v) => set({ duration: v }), "e.g. 3 days"), true);
      default:
        return field("Notes", areaIn(c.note ?? "", (v) => set({ note: v })), true);
    }
  };

  return (
    <div className="fb-overlay">
      <div className="fb-bar">
        <button type="button" className="btn sm" onClick={close}>← Back</button>
        <div className="fb-title">
          <strong>{name || flow.name}</strong>
          <span className="mut small"> {flow.code} · v{version} · {type}{objectName ? ` · ${objectName}` : ""}</span>
        </div>
        <span className={`pill ${status === "Active" ? "green" : "amber"}`}>{status}</span>
        {dirty ? <span className="pill amber">● Unsaved changes</span> : <span className="mut small">Saved</span>}
        <div style={{ flex: 1 }} />
        <button type="button" className="btn sm" disabled={undoStack.length === 0} onClick={undo} title="Undo">↩ Undo</button>
        <button type="button" className="btn sm" disabled={redoStack.length === 0} onClick={redo} title="Redo">↪ Redo</button>
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => void run(false)}>{busy === "run" ? "Running…" : "▶ Run"}</button>
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => void run(true)}>{busy === "debug" ? "Debugging…" : "🐞 Debug"}</button>
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save"}</button>
        <button type="button" className="btn primary sm" disabled={!!busy} onClick={() => void toggleActivate()}>
          {status === "Active" ? "Deactivate" : "Activate"}
        </button>
      </div>

      <div className="fb-body">
        {/* Manager toolbox */}
        <aside className="fb-toolbox">
          <div className="fb-search">
            <input placeholder="Search resources and elements…" value={toolSearch} onChange={(e) => setToolSearch(e.target.value)} />
          </div>
          <button
            type="button"
            className="btn sm"
            onClick={() => setResForm(resForm ? null : { name: "", kind: "Variable" })}
          >
            + New Resource
          </button>
          {resForm && (
            <div className="formgrid" style={{ marginTop: 6 }}>
              {field("API name", (
                <input autoFocus value={resForm.name} placeholder="e.g. leadRating"
                  onChange={(e) => setResForm({ ...resForm, name: e.target.value })} />
              ))}
              {field("Type", (
                <select value={resForm.kind} onChange={(e) => setResForm({ ...resForm, kind: e.target.value })}>
                  {["Variable", "Text", "Number", "Boolean", "Record", "Collection"].map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
              ))}
              <button
                type="button"
                className="btn primary sm wide"
                onClick={() => {
                  const n = resForm.name.trim();
                  if (!n) { toast("Give the resource an API name first.", true); return; }
                  if (resources.some((r) => r.name === n)) { toast(`Resource ${n} already exists.`, true); return; }
                  setResources((r) => [...r, { name: n, kind: resForm.kind }]);
                  setResForm(null);
                  toast(`Resource ${n} created. Use it in an Assignment to persist it in the flow.`);
                }}
              >
                Create resource
              </button>
            </div>
          )}
          <h4 className="mut small" style={{ margin: "12px 0 4px" }}>Resources</h4>
          {shownResources.length === 0 && <p className="mut small">No resources yet.</p>}
          {shownResources.map((r) => (
            <div key={r.name} className="fb-resitem">
              <span>{r.name}</span>
              <span className="mut small">{r.kind}</span>
            </div>
          ))}
          <h4 className="mut small" style={{ margin: "12px 0 4px" }}>Elements</h4>
          {shownElements.length === 0 && <p className="mut small">No elements on the canvas. Use a + button to add one.</p>}
          {CATALOG.map((g) => {
            const items = shownElements.filter((e) => metaOf(e.type).group === g.group);
            if (items.length === 0) return null;
            return (
              <div key={g.group}>
                <div className="mut small" style={{ fontWeight: 700, padding: "4px 0 2px" }}>{g.group}</div>
                {items.map((e) => (
                  <button key={e.key} type="button" className="fb-elitem" onClick={() => selectAndScroll(e.key)}>
                    <span className="fb-el-icon" style={{ background: metaOf(e.type).color }}>{metaOf(e.type).icon}</span>
                    <span>{e.label}<span className="mut small" style={{ display: "block" }}>{e.type}</span></span>
                  </button>
                ))}
              </div>
            );
          })}
        </aside>

        {/* Canvas */}
        <main className="fb-canvas" onClick={() => setSelected(null)}>
          <div className="fb-flow">
            <div
              className="fb-el fb-start"
              onClick={(e) => { e.stopPropagation(); setSelected(null); }}
              title="Flow properties"
            >
              <span className="fb-el-icon" style={{ background: metaOf("Start").color }}>{metaOf("Start").icon}</span>
              <span>
                <span className="fb-el-label">{startLabel}</span>
                <span className="fb-el-type">{type}{trigger ? ` · ${trigger}` : ""}</span>
              </span>
            </div>
            {connector(0)}
            {elements.map((el, i) => {
              const m = metaOf(el.type);
              const outcomes: string[] = el.type === "Decision" ? (el.config?.outcomes?.length ? el.config.outcomes : ["Yes", "No"]) : [];
              return (
                <div key={el.key} style={{ display: "contents" }}>
                  <div
                    id={`fb-el-${el.key}`}
                    className={`fb-el${selected === el.key ? " selected" : ""}`}
                    style={selected === el.key || highlight === i ? { outline: "2px solid var(--blue, #0176d3)", outlineOffset: 1 } : undefined}
                    onClick={(e) => { e.stopPropagation(); setSelected(el.key); }}
                  >
                    <span className="fb-el-icon" style={{ background: m.color }}>{m.icon}</span>
                    <span>
                      <span className="fb-el-label">{el.label}</span>
                      <span className="fb-el-type">{el.type}</span>
                    </span>
                  </div>
                  {outcomes.length > 0 && (
                    <div style={{ display: "flex", gap: 6, justifyContent: "center" }}>
                      {outcomes.map((o) => <span key={o} className="fb-branchlabel">{o}</span>)}
                    </div>
                  )}
                  {connector(i + 1)}
                </div>
              );
            })}
            <div className="fb-end" title="End">
              <span className="fb-el-icon" style={{ background: metaOf("End").color }}>{metaOf("End").icon}</span>
              <span className="fb-el-label">End</span>
            </div>
          </div>

          {debug && (
            <div className="fb-debug">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong>{debug.title}</strong>
                <span className="mut small">{name} · v{version}</span>
                <div style={{ flex: 1 }} />
                <button type="button" className="btn sm" onClick={() => setDebug(null)}>Close</button>
              </div>
              {debug.steps.length === 0 && <p className="mut small">No elements executed.</p>}
              <ol style={{ margin: "6px 0", paddingLeft: 18 }}>
                {debug.steps.map((s, i) => (
                  <li key={i} className="small">✓ {s}</li>
                ))}
              </ol>
              {debug.note && <p className="mut small">{debug.note}</p>}
            </div>
          )}
        </main>

        {/* Configuration / properties panel */}
        <aside className="fb-config">
          {sel ? (
            <>
              <h3 style={{ margin: "0 0 2px" }}>
                <span className="fb-el-icon" style={{ background: metaOf(sel.type).color }}>{metaOf(sel.type).icon}</span>{" "}
                {sel.type}
              </h3>
              <p className="mut small" style={{ marginTop: 0 }}>{metaOf(sel.type).desc || "Configure this element."}</p>
              <div className="formgrid">
                {field("Label", textIn(sel.label, (v) => updateEl(sel.key, { label: v })), true)}
                {configFields(sel)}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 12 }}>
                <button type="button" className="btn primary sm" onClick={() => setSelected(null)}>Done</button>
                <button type="button" className="btn danger sm" onClick={() => deleteElement(sel.key)}>Delete element</button>
              </div>
            </>
          ) : (
            <>
              <h3 style={{ margin: "0 0 2px" }}>Flow Properties</h3>
              <p className="mut small" style={{ marginTop: 0 }}>
                {flow.code} · version {version} · {status} · {elements.length} element{elements.length === 1 ? "" : "s"}.
                Click an element to configure it. Start and End are set here, not on the canvas.
              </p>
              <div className="formgrid">
                {field("Flow name", textIn(name, (v) => { setName(v); setDirty(true); }), true)}
                {field("Type", (
                  <select value={type} {...editProps} onChange={(e) => { setType(e.target.value); setDirty(true); }}>
                    {FLOW_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                ))}
                {field("Object", objectSelect(objectName, (v) => { setObjectName(v); setDirty(true); }))}
                {field("Trigger", (
                  <select value={trigger} {...editProps} onChange={(e) => { setTrigger(e.target.value); setDirty(true); }}>
                    <option value="">— Select trigger —</option>
                    {TRIGGERS.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                ))}
                {field("Schedule", textIn(schedule, (v) => { setSchedule(v); setDirty(true); }, "e.g. Weekly · Monday 9:00 AM"), true)}
              </div>
              <p className="mut small">
                Save writes a new flow version. Run needs an Active flow; Debug runs the saved version and shows each step.
              </p>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
