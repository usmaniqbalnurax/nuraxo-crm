import { prisma } from "@/lib/prisma";
import { RESOURCES, audit, jsonError, nextCode } from "@/lib/resources";
import { detectSpam, findDuplicates, scoreLead } from "@/lib/models";
export const dynamic = "force-dynamic";
// Public Web-to-Lead endpoint: website form posts here, a Lead row is created in PostgreSQL.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  if (!body.name || !body.company) return jsonError("name and company are required");
  const owner = await prisma.user.findFirst({ where: { name: "Usman Iqbal" } });
  // Pre-trained models screen every submission: spam detector, lead
  // scoring and duplicate detection run before the lead enters the pipeline.
  const spam = detectSpam(body);
  const aiScore = scoreLead({ ...body, employees: Number(body.employees ?? 0) || undefined, source: "Web-to-Lead", status: "New" });
  const existing = await prisma.lead.findMany({ take: 200, orderBy: { createdAt: "desc" }, select: { id: true, code: true, name: true, company: true, email: true, phone: true } });
  const duplicates = findDuplicates(body, existing);
  const rating = spam.verdict === "Likely spam" ? "Cold" : aiScore.score >= 70 ? "Hot" : aiScore.score >= 45 ? "Warm" : "Cold";
  const lead = await prisma.lead.create({
    data: {
      code: (await nextCode(RESOURCES.leads))!,
      name: body.name, company: body.company, title: body.title, email: body.email,
      phone: body.phone, industry: body.industry, status: "New", rating, score: spam.verdict === "Likely spam" ? Math.min(aiScore.score, 15) : aiScore.score,
      source: "Web-to-Lead", ownerId: owner?.id, ownerName: "Usman Iqbal",
    },
  });
  const submission = await prisma.webSubmission.create({ data: { kind: "lead", payload: body as object, leadId: lead.id } });
  await prisma.activity.create({ data: { actorName: "Web-to-Lead", text: `New web lead ${lead.code} ${lead.name} (${lead.company})`, relatedName: lead.company } });
  await audit("Web-to-Lead", `Created lead ${lead.code} from website form`, "leads", lead.id);
  const verified = await prisma.lead.findUnique({ where: { id: lead.id } });
  return Response.json({ data: lead, submissionId: submission.id, verified: Boolean(verified), ai: { spam, leadScore: aiScore, duplicates } }, { status: 201 });
}
