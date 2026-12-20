import { prisma } from "@/lib/prisma";
import { getAutonomy } from "@/lib/agents";
import { requireUser } from "@/lib/auth";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const [users, profiles, roles, permissionSets, groups, flows, integrations, templates, sharing, settings, setupItems, validationRules, approvalProcesses, loginHistory, audit] =
    await Promise.all([
      prisma.user.findMany({ omit: { passwordHash: true }, include: { profile: { select: { name: true } }, role: { select: { name: true } } }, orderBy: { code: "asc" } }),
      prisma.profile.findMany({ include: { permissions: true, _count: { select: { users: true } } }, orderBy: { code: "asc" } }),
      prisma.role.findMany({ include: { parent: { select: { name: true } }, _count: { select: { users: true } } }, orderBy: { code: "asc" } }),
      prisma.permissionSet.findMany({ include: { users: { include: { user: { select: { name: true } } } } } }),
      prisma.group.findMany({ include: { members: { include: { user: { select: { name: true } } } } } }),
      prisma.flow.findMany({ include: { elements: { orderBy: { position: "asc" } }, runs: { orderBy: { createdAt: "desc" }, take: 5 } }, orderBy: { code: "asc" } }),
      prisma.integration.findMany({ include: { events: { orderBy: { createdAt: "desc" }, take: 3 } }, orderBy: { name: "asc" } }),
      prisma.emailTemplate.findMany({ orderBy: { code: "asc" } }),
      prisma.sharingSetting.findMany(),
      prisma.orgSetting.findMany(),
      prisma.setupItem.findMany({ orderBy: [{ category: "asc" }, { name: "asc" }] }),
      prisma.validationRule.findMany(),
      prisma.approvalProcess.findMany(),
      prisma.loginHistory.findMany({ orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 20 }),
    ]);
  return Response.json({ users, profiles, roles, permissionSets, groups, flows, integrations, templates, sharing, settings, setupItems, validationRules, approvalProcesses, loginHistory, audit, autonomy: await getAutonomy() });
}
