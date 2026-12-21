import { RESOURCES, audit, cleanInput, delegate, jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";
import { AI_ENRICHED_ENTITIES, enrichRecord } from "@/lib/models";

export const dynamic = "force-dynamic";

async function resolve(params: Promise<{ resource: string; id: string }>) {
  const { resource, id } = await params;
  const def = RESOURCES[resource];
  return { resource, id, def };
}

export async function GET(req: Request, { params }: { params: Promise<{ resource: string; id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { resource, id, def } = await resolve(params);
  if (!def) return jsonError(`Unknown resource: ${resource}`, 404);
  const row =
    (await delegate(def).findUnique({ where: { id }, include: def.include }).catch(() => null)) ??
    (await delegate(def).findFirst({ where: { code: id }, include: def.include }).catch(() => null));
  if (!row) return jsonError("Record not found", 404);
  return Response.json({ data: AI_ENRICHED_ENTITIES.has(resource) ? enrichRecord(resource, row) : row });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ resource: string; id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { resource, id, def } = await resolve(params);
  if (!def) return jsonError(`Unknown resource: ${resource}`, 404);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = cleanInput(def, body);
  try {
    const existing =
      (await delegate(def).findUnique({ where: { id } }).catch(() => null)) ??
      (await delegate(def).findFirst({ where: { code: id } }).catch(() => null));
    if (!existing) return jsonError("Record not found", 404);
    const row = await delegate(def).update({ where: { id: existing.id }, data, include: def.include });
    await audit("Usman Iqbal", `Updated ${resource.slice(0, -1)} ${row.code ?? row.name ?? row.id}`, resource, row.id);
    const verified = await delegate(def).findUnique({ where: { id: row.id } });
    return Response.json({ data: row, verified: Boolean(verified) });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Update failed", 400);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ resource: string; id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { resource, id, def } = await resolve(params);
  if (!def) return jsonError(`Unknown resource: ${resource}`, 404);
  try {
    const existing =
      (await delegate(def).findUnique({ where: { id } }).catch(() => null)) ??
      (await delegate(def).findFirst({ where: { code: id } }).catch(() => null));
    if (!existing) return jsonError("Record not found", 404);
    await delegate(def).delete({ where: { id: existing.id } });
    await audit("Usman Iqbal", `Deleted ${resource.slice(0, -1)} ${existing.code ?? existing.name ?? existing.id}`, resource, existing.id);
    const gone = await delegate(def).findUnique({ where: { id: existing.id } });
    return Response.json({ deleted: true, verified: gone === null });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Delete failed", 400);
  }
}
