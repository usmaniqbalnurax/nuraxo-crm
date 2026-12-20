import { runSelfTest } from "@/lib/agents";
import { jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/agents/self-test { agentId?: id|code|name }
 * Runs the measured task suite (45 natural-language tasks across Sales,
 * Service, Marketing, Platform and Agent ops) against the real database
 * with [SelfTest] records, verifies each by read-back, cleans up, and
 * returns { label: "self-test", agent, passed, total, results:
 * [{ task, pass, detail }], brain, durationMs, trainingCoverage }.
 * Deterministic brain by design, so the score is reproducible.
 */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as { agentId?: string; agent?: string };
  try {
    const result = await runSelfTest(body.agentId ?? body.agent, { userPlan: auth.plan });
    return Response.json(result);
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Self-test failed", 500);
  }
}
