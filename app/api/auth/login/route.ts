import { prisma } from "@/lib/prisma";
import {
  authPayload,
  createSession,
  recordLoginHistory,
  sessionCookieHeader,
  toSessionUser,
  verifyAgainstDummy,
  verifyPassword,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    return Response.json({ error: "Invalid email or password" }, { status: 401 });
  }

  const row = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: {
      id: true, code: true, name: true, email: true, title: true,
      plan: true, company: true, active: true, frozen: true,
      passwordHash: true, profile: { select: { name: true } },
    },
  }).catch(() => null);

  // Same response (and near-same timing) for unknown email and wrong password.
  const ok = row?.passwordHash
    ? await verifyPassword(password, row.passwordHash)
    : await verifyAgainstDummy(password);
  if (!row || !ok) {
    await recordLoginHistory(req, row ? { id: row.id, name: row.name } : null, email, "Failed");
    return Response.json({ error: "Invalid email or password" }, { status: 401 });
  }
  if (!row.active || row.frozen) {
    await recordLoginHistory(req, { id: row.id, name: row.name }, email, "Blocked");
    return Response.json(
      { error: "This account is inactive. Contact your administrator." },
      { status: 403 },
    );
  }

  const token = await createSession(row.id);
  await prisma.user
    .update({ where: { id: row.id }, data: { lastLoginAt: new Date() } })
    .catch(() => undefined);
  await recordLoginHistory(req, { id: row.id, name: row.name }, email, "Success");

  return Response.json(authPayload(toSessionUser(row)), {
    headers: { "Set-Cookie": sessionCookieHeader(token) },
  });
}
