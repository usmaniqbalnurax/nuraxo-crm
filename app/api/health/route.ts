import { prisma } from "@/lib/prisma";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const [leads, agents] = await Promise.all([prisma.lead.count(), prisma.agent.count()]);
    return Response.json({ ok: true, database: "postgresql", leads, agents });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 503 });
  }
}
