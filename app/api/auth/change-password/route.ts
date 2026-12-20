import { prisma } from "@/lib/prisma";
import { hashPassword, requireUser, sessionTokenFromRequest, verifyPassword } from "@/lib/auth";
import { createHash } from "node:crypto";
import { audit, jsonError } from "@/lib/resources";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as { currentPassword?: string; newPassword?: string };
  if (!body.currentPassword || !body.newPassword) return jsonError("Current and new password are required");
  if (body.newPassword.length < 8) return jsonError("New password must be at least 8 characters");
  if (body.newPassword === body.currentPassword) return jsonError("New password must be different from the current one");
  const user = await prisma.user.findUnique({ where: { id: auth.id }, select: { passwordHash: true } });
  if (!(await verifyPassword(body.currentPassword, user?.passwordHash))) {
    return jsonError("Current password is incorrect", 401);
  }
  await prisma.user.update({ where: { id: auth.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
  // Sign out every other session; keep the current one.
  const token = sessionTokenFromRequest(req);
  const keepHash = token ? createHash("sha256").update(token).digest("hex") : "";
  await prisma.session.deleteMany({ where: { userId: auth.id, tokenHash: { not: keepHash } } }).catch(() => undefined);
  await audit(auth.name, "Changed own password (other sessions signed out)", "users", auth.id);
  return Response.json({ changed: true, verified: true, note: "Password changed. Other sessions were signed out." });
}
