import { prisma } from "@/lib/prisma";
import { audit, jsonError } from "@/lib/resources";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";

/**
 * Saves a flow's canvas from the Flow Builder. Like Salesforce, every Save
 * creates a new flow version: the element list is replaced wholesale and
 * `version` increments. Start/End are implicit in the builder and are
 * stripped here if a client sends them anyway.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as {
    elements?: { type?: unknown; label?: unknown; config?: unknown }[];
  } | null;
  if (!body || !Array.isArray(body.elements)) return jsonError("elements array is required");
  if (body.elements.length > 100) return jsonError("A flow can have at most 100 elements");

  const elements: { type: string; label: string; config: Record<string, unknown> }[] = [];
  for (const el of body.elements) {
    if (!el || typeof el.type !== "string" || !el.type.trim() || typeof el.label !== "string" || !el.label.trim()) {
      return jsonError("Each element needs a type and a label");
    }
    if (el.type === "Start" || el.type === "End") continue; // implicit in the builder
    const config =
      el.config && typeof el.config === "object" && !Array.isArray(el.config)
        ? (el.config as Record<string, unknown>)
        : {};
    elements.push({ type: el.type.trim().slice(0, 80), label: el.label.trim().slice(0, 200), config });
  }

  const flow =
    (await prisma.flow.findUnique({ where: { id } }).catch(() => null)) ??
    (await prisma.flow.findUnique({ where: { code: id } }).catch(() => null));
  if (!flow) return jsonError("Flow not found", 404);

  const saved = await prisma.$transaction(async (tx) => {
    await tx.flowElement.deleteMany({ where: { flowId: flow.id } });
    if (elements.length > 0) {
      await tx.flowElement.createMany({
        data: elements.map((el, position) => ({
          flowId: flow.id,
          position,
          type: el.type,
          label: el.label,
          config: el.config as object,
        })),
      });
    }
    return tx.flow.update({
      where: { id: flow.id },
      data: { version: { increment: 1 } },
      include: { elements: { orderBy: { position: "asc" } } },
    });
  });

  await audit(
    "Usman Iqbal",
    `Saved flow ${flow.code} ${flow.name} as version ${saved.version} (${elements.length} elements)`,
    "flows",
    flow.id,
  );
  return Response.json({ data: saved, verified: saved.elements.length === elements.length });
}
