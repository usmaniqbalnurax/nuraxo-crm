import { executeCommand } from "@/lib/agents";
import { jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { prompt?: string; agent?: string };
  if (!body.prompt?.trim()) return jsonError("prompt is required");
  try {
    const result = await executeCommand(body.prompt, body.agent);
    return Response.json(result);
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Command failed", 500);
  }
}
