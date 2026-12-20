import { randomInt } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashPassword, requireUser } from "@/lib/auth";
import { audit, jsonError, stripSensitive } from "@/lib/resources";
import { planLimits } from "@/lib/plans";
export const dynamic = "force-dynamic";
// Admin user creation with a real (scrypt-hashed) password + plan user cap.
// Edits/deactivation go through PATCH /api/users/[id].
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  const name = (body.name ?? "").trim();
  const email = (body.email ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  if (!name) return jsonError("Name is required");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return jsonError("Enter a valid email address");
  if (password.length < 8) return jsonError("Temporary password must be at least 8 characters");
  const limits = planLimits(auth.plan);
  const activeUsers = await prisma.user.count({ where: { active: true } });
  if (activeUsers >= limits.maxUsers) {
    return jsonError(`Your ${auth.plan} plan allows up to ${limits.maxUsers} active users. Deactivate someone or upgrade.`, 403);
  }
  const existing = await prisma.user.findFirst({ where: { OR: [{ email }, { username: email }] }, select: { id: true } });
  if (existing) return jsonError("A user with this email already exists", 409);
  const profile = body.profileId
    ? await prisma.profile.findUnique({ where: { id: body.profileId } }).catch(() => null)
    : await prisma.profile.findFirst({ where: { name: "Standard User" } }).catch(() => null);
  const role = body.roleId ? await prisma.role.findUnique({ where: { id: body.roleId } }).catch(() => null) : null;
  const row = await prisma.user.create({
    data: {
      code: `US-${randomInt(100000, 1000000)}`, name, username: email, email,
      title: body.title?.trim() || null, department: body.department?.trim() || null,
      phone: body.phone?.trim() || null, company: auth.company, plan: auth.plan,
      passwordHash: await hashPassword(password),
      profileId: profile?.id ?? null, roleId: role?.id ?? null, active: true,
    },
    include: { profile: { select: { id: true, name: true } }, role: { select: { id: true, name: true } } },
  });
  await audit(auth.name, `Created user ${row.code} ${name}`, "users", row.id);
  return Response.json({ data: stripSensitive(row), verified: true }, { status: 201 });
}
