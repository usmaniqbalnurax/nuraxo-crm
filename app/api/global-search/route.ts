import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";
// Full grouped search across every object (the header dropdown uses
// /api/search; this powers the "See all results" view).
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  if (!q) return Response.json({ data: [], total: 0 });
  const c = { contains: q, mode: "insensitive" as const };
  const [leads, accounts, contacts, opportunities, cases, campaigns, tasks, knowledge, segments, journeys, agents] = await Promise.all([
    prisma.lead.findMany({ where: { OR: [{ name: c }, { company: c }, { email: c }, { code: c }] }, take: 20 }),
    prisma.account.findMany({ where: { OR: [{ name: c }, { industry: c }, { code: c }] }, take: 20 }),
    prisma.contact.findMany({ where: { OR: [{ name: c }, { email: c }, { code: c }] }, take: 20 }),
    prisma.opportunity.findMany({ where: { OR: [{ name: c }, { code: c }] }, take: 20 }),
    prisma.case.findMany({ where: { OR: [{ subject: c }, { code: c }] }, take: 20 }),
    prisma.campaign.findMany({ where: { OR: [{ name: c }, { code: c }] }, take: 20 }),
    prisma.task.findMany({ where: { OR: [{ subject: c }, { relatedName: c }, { code: c }] }, take: 20 }),
    prisma.knowledgeArticle.findMany({ where: { OR: [{ title: c }, { category: c }, { body: c }, { code: c }] }, take: 20 }),
    prisma.segment.findMany({ where: { OR: [{ name: c }, { criteria: c }] }, take: 20 }),
    prisma.journey.findMany({ where: { name: c }, take: 20 }),
    prisma.agent.findMany({ where: { OR: [{ name: c }, { role: c }, { code: c }] }, take: 20 }),
  ]);
  const tag = (type: string, rows: { id: string; code?: string }[], label: (r: never) => string, sub: (r: never) => string) =>
    rows.map((r) => ({ type, id: r.id, code: r.code ?? "", label: label(r as never), sub: sub(r as never) }));
  const data = [
    ...tag("leads", leads, (r: { name: string }) => r.name, (r: { company: string; status: string }) => `${r.company} · ${r.status}`),
    ...tag("accounts", accounts, (r: { name: string }) => r.name, (r: { industry: string | null; type: string }) => `${r.industry ?? ""} · ${r.type}`),
    ...tag("contacts", contacts, (r: { name: string }) => r.name, (r: { email: string | null }) => r.email ?? ""),
    ...tag("opportunities", opportunities, (r: { name: string }) => r.name, (r: { stage: string; amount: number }) => `${r.stage} · $${r.amount.toLocaleString()}`),
    ...tag("cases", cases, (r: { subject: string }) => r.subject, (r: { status: string; priority: string }) => `${r.status} · ${r.priority}`),
    ...tag("campaigns", campaigns, (r: { name: string }) => r.name, (r: { status: string; type: string }) => `${r.type} · ${r.status}`),
    ...tag("tasks", tasks, (r: { subject: string }) => r.subject, (r: { status: string }) => r.status),
    ...tag("knowledge", knowledge, (r: { title: string }) => r.title, (r: { category: string }) => r.category),
    ...tag("segments", segments, (r: { name: string }) => r.name, (r: { criteria: string }) => r.criteria),
    ...tag("journeys", journeys, (r: { name: string }) => r.name, (r: { status: string }) => r.status),
    ...tag("agents", agents, (r: { name: string }) => r.name, (r: { cloud: string; role: string }) => `${r.cloud} · ${r.role}`),
  ];
  return Response.json({ data, total: data.length });
}
