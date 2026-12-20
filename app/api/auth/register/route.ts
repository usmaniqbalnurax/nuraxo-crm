import { randomInt } from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  authPayload,
  createSession,
  hashPassword,
  recordLoginHistory,
  sessionCookieHeader,
  toSessionUser,
} from "@/lib/auth";
import { isValidPlan } from "@/lib/plans";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const company = typeof body.company === "string" ? body.company.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const plan = body.plan ?? "Basic";

  if (!name) return Response.json({ error: "Name is required" }, { status: 400 });
  if (!EMAIL_RE.test(email)) {
    return Response.json({ error: "Enter a valid email address" }, { status: 400 });
  }
  if (password.length < 8) {
    return Response.json(
      { error: "Password must be at least 8 characters" },
      { status: 400 },
    );
  }
  if (!isValidPlan(plan)) {
    return Response.json({ error: "Choose a valid plan" }, { status: 400 });
  }

  const existing = await prisma.user
    .findFirst({
      where: {
        OR: [
          { email: { equals: email, mode: "insensitive" } },
          { username: { equals: email, mode: "insensitive" } },
        ],
      },
      select: { id: true },
    })
    .catch(() => null);
  if (existing) {
    return Response.json(
      { error: "An account with this email already exists. Try signing in." },
      { status: 409 },
    );
  }

  const profile = await prisma.profile
    .findFirst({ where: { name: "Standard User" }, select: { id: true } })
    .catch(() => null);
  const passwordHash = await hashPassword(password);

  let row = null;
  for (let attempt = 0; attempt < 5 && !row; attempt++) {
    // Numeric suffix keeps lib/resources nextCode() parsing valid.
    const code = `US-${randomInt(100000, 1000000)}`;
    try {
      row = await prisma.user.create({
        data: {
          code,
          name,
          username: email,
          email,
          company: company || null,
          plan,
          planStartedAt: new Date(),
          passwordHash,
          profileId: profile?.id ?? null,
          lastLoginAt: new Date(),
        },
        select: {
          id: true, code: true, name: true, email: true, title: true,
          plan: true, company: true, active: true, frozen: true,
          profile: { select: { name: true } },
        },
      });
    } catch (e) {
      // Unique violation: email/username race -> 409; code clash -> retry.
      const msg = e instanceof Error ? e.message : "";
      if (/email|username/i.test(msg)) {
        return Response.json(
          { error: "An account with this email already exists. Try signing in." },
          { status: 409 },
        );
      }
      if (attempt === 4) throw e;
    }
  }
  if (!row) return Response.json({ error: "Registration failed" }, { status: 500 });

  const token = await createSession(row.id);
  await recordLoginHistory(req, { id: row.id, name: row.name }, email, "Success");

  return Response.json(
    {
      ...authPayload(toSessionUser(row)),
      note: "Plan recorded. No card was charged.",
    },
    { status: 201, headers: { "Set-Cookie": sessionCookieHeader(token) } },
  );
}
