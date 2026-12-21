import { RESOURCES, audit, cleanInput, delegate, jsonError, nextCode } from "@/lib/resources";
import { getSessionUser, requireUser } from "@/lib/auth";
import { planLimits } from "@/lib/plans";
import { prisma } from "@/lib/prisma";
import { AI_ENRICHED_ENTITIES, enrichRecord } from "@/lib/models";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { resource } = await params;
  const def = RESOURCES[resource];
  if (!def) return jsonError(`Unknown resource: ${resource}`, 404);
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim();
  const take = Math.min(Number(url.searchParams.get("take") ?? url.searchParams.get("limit") ?? 100), 500);
  const page = Math.max(Number(url.searchParams.get("page") ?? 1), 1);
  const skip = (page - 1) * take;
  const where: Record<string, unknown> = {};
  // exact-match filters for known fields, e.g. ?status=New&category=queues
  for (const f of def.fields) {
    const v = url.searchParams.get(f);
    if (v !== null) where[f] = v === "true" ? true : v === "false" ? false : v;
  }
  if (q) {
    where.OR = def.search.map((f) => ({ [f]: { contains: q, mode: "insensitive" } }));
  }
  try {
    const [rows, total] = await Promise.all([
      delegate(def).findMany({
        where,
        take,
        skip,
        include: def.include,
        orderBy: def.orderBy ?? { createdAt: "desc" },
      }),
      delegate(def).count({ where }),
    ]);
    return Response.json(
      { data: AI_ENRICHED_ENTITIES.has(resource) ? rows.map((r: Record<string, unknown>) => enrichRecord(resource, r)) : rows, count: rows.length, total, page, pageSize: take, pages: Math.max(Math.ceil(total / take), 1) },
      { headers: { "Cache-Control": "private, max-age=5, stale-while-revalidate=30" } },
    );
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Database error", 500);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { resource } = await params;
  const def = RESOURCES[resource];
  if (!def) return jsonError(`Unknown resource: ${resource}`, 404);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = cleanInput(def, body);
  // Plan gate: agent creation is capped by the signed-in user's plan.
  // (Middleware only checks cookie presence; this validates the session.)
  if (resource === "agents") {
    const user = await getSessionUser(req);
    if (!user) return jsonError("Not signed in", 401);
    const limits = planLimits(user.plan);
    const existingAgents = await prisma.agent.count();
    if (existingAgents >= limits.maxAgents) {
      return jsonError(
        `Your ${user.plan} plan allows up to ${limits.maxAgents} agents. Upgrade to add more.`,
        403,
      );
    }
  }
  try {
    const code = await nextCode(def);
    if (code) data.code = code;
    const row = await delegate(def).create({ data, include: def.include });
    await audit("Usman Iqbal", `Created ${resource.slice(0, -1)} ${row.code ?? row.name ?? row.id}`, resource, row.id);
    // read-back verification
    const verified = await delegate(def).findUnique({ where: { id: row.id } });
    return Response.json({ data: row, verified: Boolean(verified) }, { status: 201 });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Create failed", 400);
  }
}
