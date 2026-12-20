import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";
// Notifications are derived live from real tables: pending approvals, due /
// overdue open tasks, failed agent runs and recent audit activity.
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const now = new Date();
  const soon = new Date(now.getTime() + 48 * 3600 * 1000);
  const [approvals, tasks, failedRuns, audit] = await Promise.all([
    prisma.approvalRequest.findMany({ where: { status: "Pending" }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.task.findMany({ where: { status: { not: "Completed" }, dueDate: { lte: soon } }, orderBy: { dueDate: "asc" }, take: 10 }),
    prisma.agentRun.findMany({ where: { status: "failed" }, orderBy: { startedAt: "desc" }, take: 5, include: { agent: { select: { name: true } } } }),
    prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8 }),
  ]);
  const items = [
    ...approvals.map((a) => ({ id: `ap-${a.id}`, kind: "approval", title: "Approval needed", text: `${a.recordName} (${a.actionType}) requested by ${a.requestedBy}`, at: a.createdAt, view: "approvals" })),
    ...tasks.map((t) => ({ id: `tk-${t.id}`, kind: "task", title: t.dueDate && t.dueDate < now ? "Overdue task" : "Task due soon", text: `${t.subject}${t.relatedName ? ` — ${t.relatedName}` : ""}`, at: t.dueDate ?? t.createdAt, view: "tasks", recordType: "tasks", recordId: t.id })),
    ...failedRuns.map((r) => ({ id: `run-${r.id}`, kind: "agent", title: "Agent run failed", text: `${r.agent?.name ?? "Agent"}: ${r.task}`, at: r.startedAt, view: "agents" })),
    ...audit.map((a) => ({ id: `au-${a.id}`, kind: "audit", title: "Recent activity", text: `${a.actorName}: ${a.action}`, at: a.createdAt, view: "setup" })),
  ].sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());
  return Response.json({ data: items, unread: approvals.length + tasks.filter((t) => t.dueDate && t.dueDate < now).length + failedRuns.length });
}
