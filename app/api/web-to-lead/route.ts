import { prisma } from "@/lib/prisma";
import { RESOURCES, audit, jsonError, nextCode } from "@/lib/resources";
export const dynamic = "force-dynamic";
// Public Web-to-Lead endpoint: website form posts here, a Lead row is created in PostgreSQL.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  if (!body.name || !body.company) return jsonError("name and company are required");
  const owner = await prisma.user.findFirst({ where: { name: "Usman Iqbal" } });
  const lead = await prisma.lead.create({
    data: {
      code: (await nextCode(RESOURCES.leads))!,
      name: body.name, company: body.company, title: body.title, email: body.email,
      phone: body.phone, industry: body.industry, status: "New", rating: "Warm", score: 55,
      source: "Web-to-Lead", ownerId: owner?.id, ownerName: "Usman Iqbal",
    },
  });
  const submission = await prisma.webSubmission.create({ data: { kind: "lead", payload: body as object, leadId: lead.id } });
  await prisma.activity.create({ data: { actorName: "Web-to-Lead", text: `New web lead ${lead.code} ${lead.name} (${lead.company})`, relatedName: lead.company } });
  await audit("Web-to-Lead", `Created lead ${lead.code} from website form`, "leads", lead.id);
  const verified = await prisma.lead.findUnique({ where: { id: lead.id } });
  return Response.json({ data: lead, submissionId: submission.id, verified: Boolean(verified) }, { status: 201 });
}
