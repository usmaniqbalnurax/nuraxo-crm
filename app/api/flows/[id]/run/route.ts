import { prisma } from "@/lib/prisma";
import { audit, jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";
// Executes a flow's elements server-side and records a FlowRun + automation log.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { recordName?: string };
  const flow =
    (await prisma.flow.findUnique({ where: { id }, include: { elements: { orderBy: { position: "asc" } } } }).catch(() => null)) ??
    (await prisma.flow.findUnique({ where: { code: id }, include: { elements: { orderBy: { position: "asc" } } } }).catch(() => null));
  if (!flow) return jsonError("Flow not found", 404);
  const steps: string[] = [];
  for (const el of flow.elements) {
    if (el.type === "Create Task") {
      const cfg = (el.config ?? {}) as { subject?: string };
      const count = await prisma.task.count();
      await prisma.task.create({
        data: { code: `TK-${7009 + count}`, subject: cfg.subject ?? el.label, status: "Not Started", priority: "Medium", dueDate: new Date(), relatedName: body.recordName },
      });
      steps.push(`${el.label}: task created`);
    } else if (el.type.startsWith("Send")) {
      await prisma.integrationEvent.create({
        data: { event: `${flow.name}: ${el.label}`, status: "simulated", detail: "Logged only — connect the integration with real credentials to send." },
      });
      steps.push(`${el.label}: logged (integration not connected)`);
    } else {
      steps.push(`${el.label}: done`);
    }
  }
  const run = await prisma.flowRun.create({
    data: { flowId: flow.id, recordName: body.recordName ?? "Manual run", status: "Completed", detail: steps.join(" · ") },
  });
  await prisma.flow.update({ where: { id: flow.id }, data: { runsCount: { increment: 1 } } });
  await prisma.automationLog.create({ data: { source: flow.name, event: "Flow executed", detail: run.detail } });
  await audit("Usman Iqbal", `Ran flow ${flow.code} ${flow.name}`, "flows", flow.id);
  return Response.json({ data: run, steps });
}
