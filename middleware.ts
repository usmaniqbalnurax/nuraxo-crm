import { NextResponse, type NextRequest } from "next/server";

/**
 * Fast auth gate for API routes.
 *
 * Middleware runs on the edge and cannot query Prisma, so this only checks
 * that a well-formed session cookie is present. Real session validation
 * (hash lookup, expiry, active/frozen) happens server-side via
 * `requireUser(req)` / `getSessionUser(req)` from lib/auth.ts — route
 * handlers that need the actual user or plan limits must call it
 * (auth/me and the agent plan gate already do).
 *
 * Public endpoints (no cookie needed): health, auth, plans, and the
 * public website form endpoints web-to-lead / web-to-case.
 * Page routes are not gated here; the UI redirects to /login on a 401
 * from /api/auth/me.
 */

const SESSION_COOKIE = "nuraxo_session";
// 32 random bytes, base64url-encoded => 43 chars.
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const PUBLIC_PREFIXES = [
  "/api/health",
  "/api/auth/",
  "/api/plans",
  "/api/web-to-lead",
  "/api/web-to-case",
];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isPublic = PUBLIC_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : `${p}/`),
  );
  if (isPublic) {
    return NextResponse.next();
  }
  const token = req.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (!TOKEN_RE.test(token)) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
