import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  if (!q) return Response.json({ data: [] });
  const contains = { contains: q, mode: "insensitive" as const };
  const [leads, accounts, contacts, opportunities, cases, campaigns, agents] = await Promise.all([
    prisma.lead.findMany({ where: { OR: [{ name: contains }, { company: contains }, { code: contains }] }, take: 5 }),
    prisma.account.findMany({ where: { OR: [{ name: contains }, { code: contains }] }, take: 5 }),
    prisma.contact.findMany({ where: { OR: [{ name: contains }, { email: contains }] }, take: 5 }),
    prisma.opportunity.findMany({ where: { OR: [{ name: contains }, { code: contains }] }, take: 5 }),
    prisma.case.findMany({ where: { OR: [{ subject: contains }, { code: contains }] }, take: 5 }),
    prisma.campaign.findMany({ where: { name: contains }, take: 5 }),
    prisma.agent.findMany({ where: { name: contains }, take: 5 }),
  ]);
  const tag = (type: string, rows: { id: string; code?: string }[], label: (r: never) => string) =>
    rows.map((r) => ({ type, id: r.id, code: r.code, label: label(r as never) }));
  return Response.json({
    data: [
      ...tag("leads", leads, (r: { name: string; company: string }) => `${r.name} — ${r.company}`),
      ...tag("accounts", accounts, (r: { name: string }) => r.name),
      ...tag("contacts", contacts, (r: { name: string }) => r.name),
      ...tag("opportunities", opportunities, (r: { name: string }) => r.name),
      ...tag("cases", cases, (r: { subject: string }) => r.subject),
      ...tag("campaigns", campaigns, (r: { name: string }) => r.name),
      ...tag("agents", agents, (r: { name: string }) => r.name),
    ],
  });
}
