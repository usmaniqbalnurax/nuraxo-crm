import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { audit, jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
// Simulated test send: logs an IntegrationEvent only. Nothing is delivered
// until real provider credentials are connected (labelled honestly).
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as { integrationId?: string; channel?: string; message?: string };
  const integration = body.integrationId
    ? await prisma.integration.findUnique({ where: { id: body.integrationId } }).catch(() => null)
    : null;
  const channel = integration?.name ?? body.channel ?? "Integration";
  const event = await prisma.integrationEvent.create({
    data: {
      integrationId: integration?.id ?? null,
      event: `Test send via ${channel}`,
      status: "simulated",
      detail: `${body.message ?? "Test message"} — simulated only, not delivered. Connect real provider credentials to send for real.`,
    },
  });
  await audit(auth.name, `Simulated test send via ${channel}`, "integrations", integration?.id);
  return Response.json({ data: event, simulated: true, sent: false, note: `${channel}: test logged as SIMULATED — nothing was actually sent.` });
}
