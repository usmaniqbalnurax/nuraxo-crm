import { executeCommand } from "@/lib/agents";
import { resolveGeminiKey } from "@/lib/llm";
import { jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/command { prompt, agent?: code|"auto" }
 * AI Command Center: understands the prompt (pretrained Gemini when a key
 * is available via server env GEMINI_API_KEY or the x-gemini-key header —
 * the user's browser-stored key, used transiently, never stored/logged —
 * else the deterministic parser), executes on PostgreSQL with read-back
 * verification, records PromptHistory, and returns
 * { intent, plan, result, verification, status, agentId, runId, brain }.
 * status: completed | awaiting_approval | needs_clarification | failed.
 */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as { prompt?: string; agent?: string };
  if (!body.prompt?.trim()) return jsonError("prompt is required");
  const geminiKey = resolveGeminiKey(req.headers.get("x-gemini-key"));
  try {
    const result = await executeCommand(body.prompt, body.agent, { geminiKey });
    return Response.json(result);
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Command failed", 500);
  }
}
