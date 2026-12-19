import { prisma } from "@/lib/prisma";
import { RESOURCES, audit, jsonError, nextCode } from "@/lib/resources";
export const dynamic = "force-dynamic";
// Public Web-to-Case endpoint: support form posts here, a Case row is created in PostgreSQL.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  if (!body.subject) return jsonError("subject is required");
  const account = body.account ? await prisma.account.findFirst({ where: { name: { contains: body.account, mode: "insensitive" } } }) : null;
  const contact = body.email ? await prisma.contact.findFirst({ where: { email: body.email } }) : null;
  const owner = await prisma.user.findFirst({ where: { name: "Bilal Ahmed" } });
  const created = await prisma.case.create({
    data: {
      code: (await nextCode(RESOURCES.cases))!,
      subject: body.subject, status: "New", priority: body.priority ?? "Medium",
      origin: "Web-to-Case", slaHours: 24, accountId: account?.id, contactId: contact?.id, ownerId: owner?.id,
    },
  });
  const submission = await prisma.webSubmission.create({ data: { kind: "case", payload: body as object, caseId: created.id } });
  await audit("Web-to-Case", `Created case ${created.code} from website form`, "cases", created.id);
  const verified = await prisma.case.findUnique({ where: { id: created.id } });
  return Response.json({ data: created, submissionId: submission.id, verified: Boolean(verified) }, { status: 201 });
}
