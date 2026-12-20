import { queueAgentRun, runAgent } from "@/lib/agents";
import { resolveGeminiKey } from "@/lib/llm";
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
  const geminiKey = resolveGeminiKey(req.headers.get("x-gemini-key"));
  try {
    if (body.wait) {
      const run = await runAgent(body.agent, body.task, undefined, { geminiKey });
      return Response.json({ runId: run.id, status: run.status, agent: run.agent, data: run });
    }
    const { run } = await queueAgentRun(body.agent, body.task, { geminiKey });
    return Response.json(
      { runId: run.id, status: "queued", agent: run.agent, data: run },
      { status: 202 },
    );
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Agent run failed", 400);
  }
}
