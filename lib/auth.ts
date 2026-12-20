import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { prisma } from "./prisma";
import { planLimits } from "./plans";

/**
 * Session-cookie auth for Nuraxo CRM.
 *
 * - Passwords: scrypt (n=16384, r=8, p=1, dklen=64, 16-byte random salt),
 *   stored as `scrypt$<base64 salt>$<base64 hash>`. Verified in constant time.
 * - Sessions: the browser holds a random 32-byte token in an httpOnly cookie;
 *   only its SHA-256 hash is stored in the Session table, so a database leak
 *   does not hand out usable session tokens. 7-day expiry.
 * - `requireUser(req)` is the real gate for API route handlers. Middleware
 *   (edge) can only check cookie presence; handlers that need the actual
 *   user / plan should call requireUser / getSessionUser.
 */

export const SESSION_COOKIE = "nuraxo_session";
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

const SCRYPT = { N: 16384, r: 8, p: 1, dklen: 64 } as const;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT.dklen, SCRYPT);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  try {
    const salt = Buffer.from(parts[1], "base64");
    const expected = Buffer.from(parts[2], "base64");
    if (salt.length === 0 || expected.length === 0) return false;
    const actual = await scryptAsync(password, salt, expected.length, SCRYPT);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * A real scrypt hash of a throwaway random value, verified against when the
 * email is unknown / has no password, so login timing does not reveal
 * whether an account exists. Computed lazily once per process.
 */
let dummyHash: Promise<string> | null = null;
export function verifyAgainstDummy(password: string): Promise<boolean> {
  dummyHash ??= hashPassword(randomBytes(32).toString("hex"));
  return dummyHash.then((h) => verifyPassword(password, h));
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  await prisma.session.create({
    data: { tokenHash: tokenHash(token), userId, expiresAt },
  });
  // Opportunistic cleanup of this user's expired sessions.
  prisma.session
    .deleteMany({ where: { userId, expiresAt: { lt: new Date() } } })
    .catch(() => undefined);
  return token;
}

export function sessionTokenFromRequest(req: Request): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE) {
      const value = part.slice(eq + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

/** Public shape of a user: never includes passwordHash. */
export type SessionUser = {
  id: string;
  code: string;
  name: string;
  email: string;
  title: string | null;
  plan: string;
  company: string | null;
  profile: string | null;
  active: boolean;
  frozen: boolean;
};

const USER_SELECT = {
  id: true,
  code: true,
  name: true,
  email: true,
  title: true,
  plan: true,
  company: true,
  active: true,
  frozen: true,
  profile: { select: { name: true } },
} as const;

type UserRow = {
  id: string;
  code: string;
  name: string;
  email: string;
  title: string | null;
  plan: string;
  company: string | null;
  active: boolean;
  frozen: boolean;
  profile: { name: string } | null;
};

export function toSessionUser(row: UserRow): SessionUser {
  const { profile, ...rest } = row;
  return { ...rest, profile: profile?.name ?? null };
}

export async function getSessionUser(req: Request): Promise<SessionUser | null> {
  const token = sessionTokenFromRequest(req);
  if (!token) return null;
  const session = await prisma.session
    .findUnique({
      where: { tokenHash: tokenHash(token) },
      select: { id: true, expiresAt: true, user: { select: USER_SELECT } },
    })
    .catch(() => null);
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  if (!session.user.active || session.user.frozen) return null;
  return toSessionUser(session.user);
}

/**
 * Real auth gate for route handlers (middleware is only a cookie-presence
 * fast gate). Returns the user, or a 401 Response to return as-is:
 *   const auth = await requireUser(req);
 *   if (auth instanceof Response) return auth;
 */
export async function requireUser(req: Request): Promise<SessionUser | Response> {
  const user = await getSessionUser(req);
  if (!user) {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }
  return user;
}

export async function destroySession(req: Request): Promise<void> {
  const token = sessionTokenFromRequest(req);
  if (!token) return;
  await prisma.session
    .deleteMany({ where: { tokenHash: tokenHash(token) } })
    .catch(() => undefined);
}

function cookieAttributes(maxAge: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function sessionCookieHeader(token: string): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieAttributes(SESSION_MAX_AGE_SECONDS)}`;
}

export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; ${cookieAttributes(0)}`;
}

/** Standard auth response body: { user, limits } (never passwordHash). */
export function authPayload(user: SessionUser) {
  return { user, limits: planLimits(user.plan) };
}

/** Best-effort LoginHistory row; never breaks the login itself. */
export async function recordLoginHistory(
  req: Request,
  user: { id: string; name: string } | null,
  email: string,
  status: "Success" | "Failed" | "Blocked",
): Promise<void> {
  try {
    await prisma.loginHistory.create({
      data: {
        userId: user?.id ?? null,
        userName: user?.name ?? email,
        ip:
          req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
          req.headers.get("x-real-ip") ??
          null,
        status,
        browser: req.headers.get("user-agent")?.slice(0, 255) ?? null,
      },
    });
  } catch {
    /* history must never break auth */
  }
}
