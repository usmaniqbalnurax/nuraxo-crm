import { decideApproval } from "@/lib/agents";
import { jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { approve?: boolean; decidedBy?: string };
  try {
    return Response.json(await decideApproval(id, Boolean(body.approve), body.decidedBy));
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Decision failed", 400);
  }
}
