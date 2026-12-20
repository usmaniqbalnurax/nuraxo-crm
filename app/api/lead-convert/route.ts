import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { audit, jsonError, nextCode, RESOURCES } from "@/lib/resources";
export const dynamic = "force-dynamic";
// Salesforce-style lead conversion: create Account + Contact (+ optional
// Opportunity), link them on the lead and mark it Converted.
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as { id?: string; createOpportunity?: boolean };
  const lead = body.id ? await prisma.lead.findUnique({ where: { id: body.id } }).catch(() => null) : null;
  if (!lead) return jsonError("Lead not found", 404);
  if (lead.status === "Converted") return jsonError("This lead is already converted");
  const account = await prisma.account.create({
    data: { code: (await nextCode(RESOURCES.accounts))!, name: lead.company, industry: lead.industry, type: "Customer", employees: lead.employees, phone: lead.phone },
  });
  const contact = await prisma.contact.create({
    data: { code: (await nextCode(RESOURCES.contacts))!, name: lead.name, title: lead.title, email: lead.email, phone: lead.phone, accountId: account.id },
  });
  let opportunity = null;
  if (body.createOpportunity) {
    opportunity = await prisma.opportunity.create({
      data: { code: (await nextCode(RESOURCES.opportunities))!, name: `${lead.company} — New Business`, stage: "Discovery", probability: 10, accountId: account.id, contactId: contact.id },
    });
  }
  const updated = await prisma.lead.update({
    where: { id: lead.id },
    data: { status: "Converted", convertedAccountId: account.id, convertedContactId: contact.id },
  });
  await prisma.activity.create({
    data: { actorName: auth.name, text: `Converted lead ${lead.code} into account ${account.code} and contact ${contact.code}${opportunity ? ` with opportunity ${opportunity.code}` : ""}`, relatedType: "leads", relatedId: lead.id, relatedName: lead.name },
  });
  await audit(auth.name, `Converted lead ${lead.code}`, "leads", lead.id);
  return Response.json({ data: updated, account, contact, opportunity, verified: true });
}
