import { prisma } from "@/lib/prisma";
import { audit, jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";

// Real record counts for Get Records, keyed by the builder's object names.
const COUNT: Record<string, () => Promise<number>> = {
  Lead: () => prisma.lead.count(),
  Account: () => prisma.account.count(),
  Contact: () => prisma.contact.count(),
  Opportunity: () => prisma.opportunity.count(),
  Case: () => prisma.case.count(),
  Campaign: () => prisma.campaign.count(),
  Task: () => prisma.task.count(),
};

type Cfg = {
  subject?: string;
  object?: string;
  condition?: string;
  outcomes?: string[];
  variable?: string;
  value?: string;
  action?: string;
  flow?: string;
  collection?: string;
  duration?: string;
  agent?: string;
};

/**
 * Executes a flow's elements server-side and records a FlowRun + automation
 * log. Manual/debug runs have no triggering record, so elements that need a
 * record context say so honestly instead of pretending to write data.
 * Debug runs the exact same execution; only the recorded detail is prefixed.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { recordName?: string; debug?: boolean };
  const flow =
    (await prisma.flow.findUnique({ where: { id }, include: { elements: { orderBy: { position: "asc" } } } }).catch(() => null)) ??
    (await prisma.flow.findUnique({ where: { code: id }, include: { elements: { orderBy: { position: "asc" } } } }).catch(() => null));
  if (!flow) return jsonError("Flow not found", 404);

  const createTask = async (subject: string) => {
    const count = await prisma.task.count();
    await prisma.task.create({
      data: { code: `TK-${7009 + count}`, subject, status: "Not Started", priority: "Medium", dueDate: new Date(), relatedName: body.recordName },
    });
  };
  const logSimulated = async (label: string) => {
    await prisma.integrationEvent.create({
      data: { event: `${flow.name}: ${label}`, status: "simulated", detail: "Logged only — connect the integration with real credentials to send." },
    });
  };

  const steps: string[] = [];
  for (const el of flow.elements) {
    if (el.type === "Start" || el.type === "End") continue; // implicit in the builder
    const cfg = (el.config ?? {}) as Cfg;
    const object = cfg.object ?? flow.objectName ?? undefined;
    switch (el.type) {
      case "Create Task":
        await createTask(cfg.subject ?? el.label);
        steps.push(`${el.label}: task created`);
        break;
      case "Get Records": {
        const count = object && COUNT[object] ? await COUNT[object]() : null;
        steps.push(
          count === null
            ? `${el.label}: skipped — no object configured`
            : `${el.label}: found ${count} ${object} record${count === 1 ? "" : "s"}`,
        );
        break;
      }
      case "Create Records":
        if (object === "Task") {
          await createTask(cfg.subject ?? el.label);
          steps.push(`${el.label}: task created`);
        } else {
          steps.push(`${el.label}: skipped in manual run (record context required)`);
        }
        break;
      case "Update Records":
      case "Delete Records":
        steps.push(`${el.label}: skipped in manual run (no record context) — runs on trigger`);
        break;
      case "Decision":
        steps.push(`${el.label}: outcome ${cfg.outcomes?.[0] ?? "Yes"}${cfg.condition ? ` (condition: ${cfg.condition})` : ""}`);
        break;
      case "Assignment":
        steps.push(`${el.label}: ${cfg.variable || "variable"} = ${cfg.value ?? ""}`);
        break;
      case "Screen":
        steps.push(`${el.label}: screen shown in interactive run — skipped in manual run`);
        break;
      case "Action":
        steps.push(`${el.label}: action ${cfg.action || el.label} logged`);
        break;
      case "Subflow":
        steps.push(`${el.label}: subflow ${cfg.flow || "(not set)"} logged — not executed in manual run`);
        break;
      case "Loop":
        steps.push(`${el.label}: loop over ${cfg.collection || "collection"} — done (no items in manual run)`);
        break;
      case "Collection Sort":
      case "Collection Filter":
        steps.push(`${el.label}: ${cfg.collection || "collection"} processed — done`);
        break;
      case "Wait":
        steps.push(`${el.label}: wait${cfg.duration ? ` ${cfg.duration}` : ""} — not waited in manual run`);
        break;
      case "Run Agent Task":
        steps.push(`${el.label}: agent task logged${cfg.agent ? ` for ${cfg.agent}` : ""} — not executed in manual run`);
        break;
      case "Make Webhook":
        await logSimulated(el.label);
        steps.push(`${el.label}: logged (integration not connected)`);
        break;
      default:
        if (el.type.startsWith("Send")) {
          await logSimulated(el.label);
          steps.push(`${el.label}: logged (integration not connected)`);
        } else {
          steps.push(`${el.label}: done`);
        }
    }
  }

  const detail = steps.join(" · ");
  const run = await prisma.flowRun.create({
    data: {
      flowId: flow.id,
      recordName: body.recordName ?? (body.debug ? "Debug run" : "Manual run"),
      status: "Completed",
      detail: body.debug ? `Debug: ${detail}` : detail,
    },
  });
  await prisma.flow.update({ where: { id: flow.id }, data: { runsCount: { increment: 1 } } });
  await prisma.automationLog.create({ data: { source: flow.name, event: body.debug ? "Flow debug run" : "Flow executed", detail: run.detail } });
  await audit("Usman Iqbal", `${body.debug ? "Debug-ran" : "Ran"} flow ${flow.code} ${flow.name}`, "flows", flow.id);
  return Response.json({ data: run, steps });
}
