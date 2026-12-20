import { recoverStrandedRuns, resolveAgent } from "@/lib/agents";
import { prisma } from "@/lib/prisma";
import { jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/agents/runs?agentId=<id|code>&status=<status>&limit=<n>
 * Newest first, including the live steps array — designed for UI polling
 * of async runs. Also accepts ?runId=<id> for a single run.
 * Response: { data: [run...], count } where run includes agent {id,name,code},
 * status (queued|running|completed|failed|awaiting_approval), steps,
 * output and verification (incl. brain + intent).
 */
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const runId = url.searchParams.get("runId");
  const agentRef = url.searchParams.get("agentId") ?? url.searchParams.get("agent");
  const status = url.searchParams.get("status");
  const limitRaw = Number(url.searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;

  try {
    // Polling is the recovery trigger for runs stranded by a restart.
    await recoverStrandedRuns().catch(() => undefined);
    if (runId) {
      const run = await prisma.agentRun.findUnique({
        where: { id: runId },
        include: { agent: { select: { id: true, name: true, code: true } } },
      });
      if (!run) return jsonError("Run not found", 404);
      return Response.json({ data: [run], run, count: 1 });
    }
    const where: Record<string, unknown> = {};
    if (agentRef) {
      const agent = await resolveAgent(agentRef);
      if (!agent) return jsonError(`Agent not found: ${agentRef}`, 404);
      where.agentId = agent.id;
    }
    if (status) where.status = status;
    const runs = await prisma.agentRun.findMany({
      where,
      include: { agent: { select: { id: true, name: true, code: true } } },
      orderBy: { startedAt: "desc" },
      take: limit,
    });
    return Response.json({ data: runs, count: runs.length });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Could not list runs", 500);
  }
}
