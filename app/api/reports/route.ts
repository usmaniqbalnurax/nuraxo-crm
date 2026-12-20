import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";
// Filterable report aggregates: ?from=YYYY-MM-DD&to=YYYY-MM-DD&status=&stage=&priority=
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const from = url.searchParams.get("from"); const to = url.searchParams.get("to");
  const status = url.searchParams.get("status") ?? ""; const stage = url.searchParams.get("stage") ?? "";
  const priority = url.searchParams.get("priority") ?? "";
  const range = from || to ? { createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(`${to}T23:59:59`) } : {}) } } : {};
  const [pipelineByStage, leadsByStatus, leadsByRating, casesByPriority, casesByStatus, campaigns, tasksByStatus, opps, leadCount, caseCount] = await Promise.all([
    prisma.opportunity.groupBy({ by: ["stage"], where: { ...range, ...(stage ? { stage } : {}) }, _sum: { amount: true }, _count: true }),
    prisma.lead.groupBy({ by: ["status"], where: { ...range, ...(status ? { status } : {}) }, _count: true }),
    prisma.lead.groupBy({ by: ["rating"], where: range, _count: true }),
    prisma.case.groupBy({ by: ["priority"], where: { ...range, ...(priority ? { priority } : {}) }, _count: true }),
    prisma.case.groupBy({ by: ["status"], where: range, _count: true }),
    prisma.campaign.findMany({ where: range, orderBy: { revenue: "desc" }, take: 10, select: { name: true, status: true, budget: true, revenue: true, leads: true, sent: true, opens: true, clicks: true } }),
    prisma.task.groupBy({ by: ["status"], where: range, _count: true }),
    prisma.opportunity.findMany({ where: { ...range, stage: { notIn: ["Closed Won", "Closed Lost"] } }, select: { amount: true, probability: true } }),
    prisma.lead.count({ where: range }),
    prisma.case.count({ where: range }),
  ]);
  const pipeline = opps.reduce((s, o) => s + o.amount, 0);
  const weighted = Math.round(opps.reduce((s, o) => s + (o.amount * o.probability) / 100, 0));
  return Response.json({ kpis: { pipeline, weighted, leads: leadCount, cases: caseCount, openOpportunities: opps.length },
    pipelineByStage, leadsByStatus, leadsByRating, casesByPriority, casesByStatus, campaigns, tasksByStatus });
}
