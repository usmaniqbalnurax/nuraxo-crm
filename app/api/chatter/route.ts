import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { audit, jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
// Chatter / notes / case comments + activity timeline, stored as Activity
// rows linked by relatedType + relatedId (existing schema, no migration).
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "";
  const id = url.searchParams.get("id") ?? "";
  const name = url.searchParams.get("name") ?? "";
  if (!type || !id) return jsonError("type and id are required");
  const [activities, tasks, auditRows] = await Promise.all([
    prisma.activity.findMany({
      where: { OR: [{ relatedType: type, relatedId: id }, ...(name ? [{ relatedName: name }] : [])] },
      orderBy: { createdAt: "desc" }, take: 50,
    }),
    prisma.task.findMany({ where: { relatedType: type, relatedId: id }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.auditLog.findMany({ where: { entityType: type, entityId: id }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  return Response.json({ data: activities, tasks, audit: auditRows });
}
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  const text = (body.body ?? "").trim();
  if (!body.type || !body.id || !text) return jsonError("type, id and a non-empty post are required");
  const kind = body.kind === "comment" ? "Comment" : body.kind === "note" ? "Note" : "Chatter";
  const row = await prisma.activity.create({
    data: { actorName: auth.name, isAgent: false, text: `${kind}: ${text}`, relatedType: body.type, relatedId: body.id, relatedName: body.name || null },
  });
  await audit(auth.name, `Posted ${kind.toLowerCase()} on ${body.name ?? body.type}`, body.type, body.id);
  return Response.json({ data: row, verified: true }, { status: 201 });
}
