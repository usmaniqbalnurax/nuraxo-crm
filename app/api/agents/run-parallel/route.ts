import { runAgentsParallel } from "@/lib/agents";
import { jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { items?: { agent: string; task: string }[] };
  if (!body.items?.length) return jsonError("items[] is required");
  try {
    const started = Date.now();
    const runs = await runAgentsParallel(body.items);
    return Response.json({ data: runs, parallel: true, durationMs: Date.now() - started });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Parallel run failed", 400);
  }
}
