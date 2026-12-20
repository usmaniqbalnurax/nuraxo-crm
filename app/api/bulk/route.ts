import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { RESOURCES, audit, cleanInput, delegate, jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
const ALLOWED = new Set(["leads","accounts","contacts","opportunities","cases","campaigns","tasks","knowledge","segments","journeys"]);
// Mass actions. Bulk update applies immediately; bulk delete is sensitive, so
// it creates one ApprovalRequest per record (decideApproval executes it).
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as { resource?: string; ids?: string[]; action?: string; fields?: Record<string, unknown> };
  const resource = body.resource ?? "";
  const ids = Array.isArray(body.ids) ? body.ids.slice(0, 200) : [];
  if (!ALLOWED.has(resource) || !RESOURCES[resource]) return jsonError("Bulk actions are not available for this object");
  if (!ids.length) return jsonError("Select at least one record");
  const def = RESOURCES[resource];
  try {
    if (body.action === "update") {
      const data = cleanInput(def, body.fields ?? {});
      if (!Object.keys(data).length) return jsonError("Nothing to update");
      const result = await delegate(def).updateMany({ where: { id: { in: ids } }, data });
      await audit(auth.name, `Bulk updated ${result.count} ${resource}: ${JSON.stringify(data)}`, resource);
      return Response.json({ updated: result.count, verified: true });
    }
    if (body.action === "delete") {
      const rows = await delegate(def).findMany({ where: { id: { in: ids } }, select: { id: true, code: true } }).catch(() =>
        delegate(def).findMany({ where: { id: { in: ids } }, select: { id: true } }));
      for (const row of rows as { id: string; code?: string }[]) {
        await prisma.approvalRequest.create({
          data: {
            recordName: `${resource.slice(0, -1)} ${row.code ?? row.id} (bulk delete)`,
            actionType: "delete",
            actionPayload: { resource, id: row.id, action: "delete" },
            requestedBy: auth.name, status: "Pending",
          },
        });
      }
      await audit(auth.name, `Requested bulk delete approval for ${rows.length} ${resource}`, resource);
      return Response.json({ approvalRequests: rows.length, verified: true, note: "Nothing deleted yet — approve in the Approvals inbox to execute." });
    }
    return jsonError("Unknown bulk action");
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Bulk action failed", 400);
  }
}
