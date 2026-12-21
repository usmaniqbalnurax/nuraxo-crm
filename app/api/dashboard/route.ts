import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { winProbability } from "@/lib/models";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const [leads, hotLeads, accounts, contacts, openOpps, openCases, criticalCases, activeCampaigns, openTasks, agents, pendingApprovals, activities, pipelineByStage, casesByPriority, leadsByStatus] =
    await Promise.all([
      prisma.lead.count(),
      prisma.lead.count({ where: { rating: "Hot", status: { not: "Converted" } } }),
      prisma.account.count(),
      prisma.contact.count(),
      prisma.opportunity.findMany({ where: { stage: { notIn: ["Closed Won", "Closed Lost"] } } }),
      prisma.case.count({ where: { status: { not: "Closed" } } }),
      prisma.case.count({ where: { status: { not: "Closed" }, priority: "Critical" } }),
      prisma.campaign.count({ where: { status: "Active" } }),
      prisma.task.count({ where: { status: { not: "Completed" } } }),
      prisma.agent.count({ where: { enabled: true } }),
      prisma.approvalRequest.count({ where: { status: "Pending" } }),
      prisma.activity.findMany({ orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.opportunity.groupBy({ by: ["stage"], _sum: { amount: true }, _count: true }),
      prisma.case.groupBy({ by: ["priority"], where: { status: { not: "Closed" } }, _count: true }),
      prisma.lead.groupBy({ by: ["status"], _count: true }),
    ]);
  const pipeline = openOpps.reduce((s, o) => s + o.amount, 0);
  const weighted = openOpps.reduce((s, o) => s + (o.amount * o.probability) / 100, 0);
  const weightedAi = openOpps.reduce((s, o) => s + winProbability(o).expectedValue, 0);
  return Response.json({
    kpis: { leads, hotLeads, accounts, contacts, openOpportunities: openOpps.length, pipeline, weighted: Math.round(weighted), weightedAi: Math.round(weightedAi), openCases, criticalCases, activeCampaigns, openTasks, agents, pendingApprovals },
    pipelineByStage, casesByPriority, leadsByStatus, activities,
  });
}
