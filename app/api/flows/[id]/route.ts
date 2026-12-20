import { RESOURCES, audit, cleanInput, delegate, jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Thin route so /api/flows/[id] works alongside the run/ and elements/
// sub-routes (the static "flows" segment shadows the generic [resource]
// route, so GET/PATCH/DELETE are handled here with the same rules).
const def = RESOURCES.flows;

async function find(id: string) {
  return (
    (await delegate(def).findUnique({ where: { id }, include: def.include }).catch(() => null)) ??
    (await delegate(def).findFirst({ where: { code: id }, include: def.include }).catch(() => null))
  );
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const row = await find(id);
  if (!row) return jsonError("Flow not found", 404);
  return Response.json({ data: row });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = cleanInput(def, body);
  try {
    const existing = await find(id);
    if (!existing) return jsonError("Flow not found", 404);
    const row = await delegate(def).update({ where: { id: existing.id }, data, include: def.include });
    await audit("Usman Iqbal", `Updated flow ${row.code} ${row.name}`, "flows", row.id);
    const verified = await delegate(def).findUnique({ where: { id: row.id } });
    return Response.json({ data: row, verified: Boolean(verified) });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Update failed", 400);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  try {
    const existing = await find(id);
    if (!existing) return jsonError("Flow not found", 404);
    await delegate(def).delete({ where: { id: existing.id } });
    await audit("Usman Iqbal", `Deleted flow ${existing.code} ${existing.name}`, "flows", existing.id);
    const gone = await delegate(def).findUnique({ where: { id: existing.id } });
    return Response.json({ deleted: true, verified: gone === null });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Delete failed", 400);
  }
}
