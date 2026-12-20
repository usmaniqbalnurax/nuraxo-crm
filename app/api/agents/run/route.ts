import { queueAgentRun } from "@/lib/agents";
import { jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/agents/run { agent: id|code|name, task, wait?: boolean }
 * Queues an async run and returns immediately:
 *   202 { runId, status: "queued", agent, data: run }
 * Poll GET /api/agents/runs for the live step log. With wait:true the
 * response blocks until the run finishes (back-compat for sync callers).
 * Optional header x-gemini-key: user's browser-stored Gemini key, used
 * transiently for this run only — never stored or logged. Server env
 * GEMINI_API_KEY takes precedence when set.
 */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as {
    agent?: string;
    task?: string;
    wait?: boolean;
  };
  if (!body.agent || !body.task?.trim()) return jsonError("agent and task are required");
  const geminiKey = req.headers.get("x-gemini-key");
  try {
    const { run, completion } = await queueAgentRun(body.agent, body.task, {
      geminiKey, userPlan: auth.plan,
    });
    if (body.wait) {
      // A failed run is a result, not a transport error: return the run
      // (with its step log and error output) instead of throwing it away.
      const finished = await completion;
      return Response.json({ runId: finished.id, status: finished.status, agent: finished.agent, data: finished });
    }
    return Response.json(
      { runId: run.id, status: "queued", agent: run.agent, data: run },
      { status: 202 },
    );
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Agent run failed", 400);
  }
}
