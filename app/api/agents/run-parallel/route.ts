import { runAgentsParallel } from "@/lib/agents";
import { jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/agents/run-parallel { items: [{ agent, task }] }
 * Queues every item at once and returns immediately:
 *   202 { runIds: [...], runs: [{ runId, agent, status: "queued" }], parallel: true }
 * Different agents execute truly in parallel, each with its own session and
 * step log; items for the same agent queue in submission order.
 * Poll GET /api/agents/runs for progress. Optional x-gemini-key header as
 * in /api/agents/run.
 */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as {
    items?: { agent: string; task: string }[];
  };
  if (!body.items?.length) return jsonError("items[] is required");
  if (body.items.some((i) => !i.agent || !i.task?.trim())) {
    return jsonError("every item needs agent and task");
  }
  const geminiKey = req.headers.get("x-gemini-key");
  try {
    // Queued sequentially so same-agent items keep submission order;
    // execution across agents is parallel.
    const queued = await runAgentsParallel(body.items, { geminiKey, userPlan: auth.plan });
    const runs = queued.map((run) => ({
      runId: run.id,
      agent: run.agent,
      status: "queued" as const,
      task: run.task,
    }));
    return Response.json(
      { runIds: runs.map((r) => r.runId), runs, data: runs, parallel: true },
      { status: 202 },
    );
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Parallel run failed", 400);
  }
}
