import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { audit, jsonError, stripSensitive } from "@/lib/resources";
export const dynamic = "force-dynamic";
const SELECT = { id: true, code: true, name: true, email: true, title: true, department: true, phone: true, company: true, plan: true, active: true, lastLoginAt: true, profile: { select: { name: true } }, role: { select: { name: true } } } as const;
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const user = await prisma.user.findUnique({ where: { id: auth.id }, select: SELECT });
  return Response.json({ user: stripSensitive(user) });
}
export async function PATCH(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  const data: Record<string, string | null> = {};
  for (const f of ["name", "title", "department", "phone", "company"] as const) {
    if (typeof body[f] === "string") data[f] = body[f].trim() || null;
  }
  if (!data.name) return jsonError("Name cannot be empty");
  const user = await prisma.user.update({ where: { id: auth.id }, data, select: SELECT });
  await audit(auth.name, "Updated own profile", "users", auth.id);
  return Response.json({ user: stripSensitive(user), verified: true });
}
