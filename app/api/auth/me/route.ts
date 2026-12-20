import { authPayload, getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getSessionUser(req);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  return Response.json(authPayload(user));
}
