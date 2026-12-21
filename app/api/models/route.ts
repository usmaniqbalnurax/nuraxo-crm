import { MODEL_REGISTRY, runModel } from "@/lib/models";
import { jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * GET  /api/models            -> registry of the 12 pre-trained model modules
 * POST /api/models {model, input} -> run one model live (AI Models test boxes)
 * Models run in-process with baked-in pretrained weights; no external calls.
 */
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  return Response.json({ data: MODEL_REGISTRY, count: MODEL_REGISTRY.length, status: "active" });
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as { model?: string; input?: unknown };
  if (!body.model) return jsonError("model is required");
  const info = MODEL_REGISTRY.find((m) => m.id === body.model);
  if (!info) return jsonError(`Unknown model: ${body.model}`, 404);
  const started = performance.now();
  try {
    const output = runModel(body.model, body.input ?? info.example);
    return Response.json({
      model: info.id,
      name: info.name,
      version: info.version,
      output,
      latencyMs: Math.round((performance.now() - started) * 10) / 10,
    });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Model run failed", 400);
  }
}
