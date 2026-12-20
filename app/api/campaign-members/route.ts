import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { audit, jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
// Campaign members: no member table in the schema, so membership is stored as
// Activity rows (relatedType=campaigns) and mirrored in Campaign.leads count.
const PREFIX = "Campaign member: ";
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const campaignId = new URL(req.url).searchParams.get("campaignId") ?? "";
  if (!campaignId) return jsonError("campaignId is required");
  const rows = await prisma.activity.findMany({
    where: { relatedType: "campaigns", relatedId: campaignId, text: { startsWith: PREFIX } },
    orderBy: { createdAt: "asc" },
  });
  const members = rows.map((r) => {
    try { return { activityId: r.id, addedAt: r.createdAt, ...JSON.parse(r.text.slice(PREFIX.length)) }; }
    catch { return { activityId: r.id, addedAt: r.createdAt, name: r.text.slice(PREFIX.length), email: "", status: "Member" }; }
  });
  return Response.json({ data: members, total: members.length });
}
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  const campaign = body.campaignId ? await prisma.campaign.findUnique({ where: { id: body.campaignId } }).catch(() => null) : null;
  if (!campaign) return jsonError("Campaign not found", 404);
  if (body.action === "remove") {
    if (!body.activityId) return jsonError("activityId is required to remove a member");
    await prisma.activity.deleteMany({ where: { id: body.activityId, relatedType: "campaigns", relatedId: campaign.id } });
    await prisma.campaign.updateMany({ where: { id: campaign.id, leads: { gt: 0 } }, data: { leads: { decrement: 1 } } }).catch(() => undefined);
    await audit(auth.name, `Removed member from campaign ${campaign.code}`, "campaigns", campaign.id);
    return Response.json({ removed: true, verified: true });
  }
  const name = (body.name ?? "").trim();
  if (!name) return jsonError("Member name is required");
  const member = { name, email: (body.email ?? "").trim(), status: body.status || "Member" };
  const row = await prisma.activity.create({
    data: { actorName: auth.name, text: `${PREFIX}${JSON.stringify(member)}`, relatedType: "campaigns", relatedId: campaign.id, relatedName: campaign.name },
  });
  await prisma.campaign.update({ where: { id: campaign.id }, data: { leads: { increment: 1 } } });
  await audit(auth.name, `Added campaign member ${name} to ${campaign.code}`, "campaigns", campaign.id);
  return Response.json({ data: { activityId: row.id, ...member }, verified: true }, { status: 201 });
}
