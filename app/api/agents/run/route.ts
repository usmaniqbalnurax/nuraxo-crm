import { runAgent } from "@/lib/agents";
import { jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { agent?: string; task?: string };
  if (!body.agent || !body.task) return jsonError("agent and task are required");
  try {
    return Response.json({ data: await runAgent(body.agent, body.task) });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Agent run failed", 400);
  }
}
