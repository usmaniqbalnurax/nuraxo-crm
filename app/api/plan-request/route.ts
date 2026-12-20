import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { audit, jsonError } from "@/lib/resources";
import { isValidPlan } from "@/lib/plans";
export const dynamic = "force-dynamic";
// Plan change = recorded request (approval inbox). No payment is taken and the
// plan is not silently switched; an admin applies it after approval.
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as { plan?: string };
  if (!isValidPlan(body.plan)) return jsonError("Choose a valid plan");
  if (body.plan === auth.plan) return jsonError(`You are already on the ${auth.plan} plan`);
  const row = await prisma.approvalRequest.create({
    data: {
      recordName: `Plan change: ${auth.plan} → ${body.plan} (${auth.email})`,
      actionType: "plan-change",
      actionPayload: { action: "plan-change", from: auth.plan, to: body.plan, userId: auth.id },
      requestedBy: auth.name, status: "Pending",
    },
  });
  await audit(auth.name, `Requested plan change ${auth.plan} → ${body.plan}`, "users", auth.id);
  return Response.json({ data: row, verified: true, note: "Request recorded in the Approvals inbox. No payment taken; your plan changes only after an admin approves and applies it." }, { status: 201 });
}
