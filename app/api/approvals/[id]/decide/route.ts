import { decideApproval } from "@/lib/agents";
import { jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { approve?: boolean; decidedBy?: string };
  try {
    return Response.json(await decideApproval(id, Boolean(body.approve), body.decidedBy));
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Decision failed", 400);
  }
}
