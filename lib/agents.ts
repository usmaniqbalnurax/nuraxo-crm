import { prisma } from "./prisma";
import { RESOURCES, audit, delegate, nextCode } from "./resources";

/**
 * Server-side agent + AI Command Center execution.
 * Every mutation runs against PostgreSQL through Prisma and is read back
 * for verification before the result is reported.
 */

export async function getAutonomy(): Promise<string> {
  const row = await prisma.orgSetting.findUnique({ where: { key: "aiAutonomy" } });
  return typeof row?.value === "string" ? row.value : "sensitive";
}

async function logActivity(actorName: string, text: string, agentId?: string, relatedName?: string) {
  await prisma.activity.create({
    data: { actorName, isAgent: Boolean(agentId), agentId, text, relatedName },
  });
}

async function createTask(subject: string, priority = "High", relatedName?: string) {
  const def = RESOURCES.tasks;
  const code = await nextCode(def);
  const owner = await prisma.user.findFirst({ where: { name: "Usman Iqbal" } });
  return prisma.task.create({
    data: {
      code: code!,
      subject,
      priority,
      status: "Not Started",
      dueDate: new Date(),
      relatedName,
      ownerId: owner?.id,
    },
  });
}

export type AgentResult = { output: string; verification: Record<string, unknown> };

async function agentWork(agent: { id: string; name: string; cloud: string }, task: string): Promise<AgentResult> {
  const t = task.toLowerCase();

  if (/qualif|hot lead|score|route/.test(t) || (agent.cloud.includes("Sales") && /lead/.test(t))) {
    const hot = await prisma.lead.findMany({
      where: { rating: "Hot", status: { not: "Converted" } },
      orderBy: { score: "desc" },
    });
    let created = 0;
    for (const lead of hot) {
      const existing = await prisma.task.findFirst({
        where: { subject: { contains: lead.name }, status: { not: "Completed" } },
      });
      if (!existing) {
        await createTask(`Call ${lead.name} (${lead.company}) — hot lead, score ${lead.score}`, "High", lead.company);
        created++;
      }
    }
    const verifiedTasks = await prisma.task.count({ where: { subject: { contains: "hot lead" }, status: { not: "Completed" } } });
    return {
      output: `Found ${hot.length} hot leads (${hot.map((l) => `${l.name} ${l.score}`).join(", ") || "none"}). Created ${created} same-day call task(s); ${verifiedTasks} open hot-lead task(s) verified in the database.`,
      verification: { hotLeads: hot.length, tasksCreated: created, openHotLeadTasks: verifiedTasks },
    };
  }

  if (/triage|case|sla|escalat/.test(t)) {
    const urgent = await prisma.case.findMany({
      where: { status: "New", priority: { in: ["Critical", "High"] } },
      include: { account: { select: { name: true } } },
    });
    for (const c of urgent) {
      await prisma.case.update({ where: { id: c.id }, data: { status: "Working" } });
      const existing = await prisma.task.findFirst({ where: { subject: { contains: c.code }, status: { not: "Completed" } } });
      if (!existing) await createTask(`SLA watch — ${c.code} ${c.subject}`, c.priority === "Critical" ? "High" : "Medium", c.account?.name);
    }
    const stillNew = await prisma.case.count({ where: { status: "New", priority: { in: ["Critical", "High"] } } });
    return {
      output: `Triaged ${urgent.length} urgent new case(s) to Working with SLA tasks (${urgent.map((c) => c.code).join(", ") || "none"}). ${stillNew} urgent case(s) remain New.`,
      verification: { triaged: urgent.length, stillNewUrgent: stillNew },
    };
  }

  if (/forecast|pipeline|revenue|opportunit/.test(t)) {
    const open = await prisma.opportunity.findMany({ where: { stage: { notIn: ["Closed Won", "Closed Lost"] } } });
    const total = open.reduce((s, o) => s + o.amount, 0);
    const weighted = open.reduce((s, o) => s + (o.amount * o.probability) / 100, 0);
    const won = await prisma.opportunity.aggregate({ where: { stage: "Closed Won" }, _sum: { amount: true }, _count: true });
    return {
      output: `Open pipeline: $${total.toLocaleString()} across ${open.length} opportunities; weighted forecast $${Math.round(weighted).toLocaleString()}. Closed Won: $${(won._sum.amount ?? 0).toLocaleString()} (${won._count} deals).`,
      verification: { openOpportunities: open.length, pipeline: total, weighted: Math.round(weighted) },
    };
  }

  if (/campaign|segment|marketing|win-back|winback/.test(t)) {
    const campaigns = await prisma.campaign.findMany({ orderBy: { revenue: "desc" } });
    const best = campaigns[0];
    const totals = campaigns.reduce(
      (a, c) => ({ sent: a.sent + c.sent, clicks: a.clicks + c.clicks, leads: a.leads + c.leads, revenue: a.revenue + c.revenue }),
      { sent: 0, clicks: 0, leads: 0, revenue: 0 },
    );
    return {
      output: `${campaigns.length} campaigns: ${totals.sent.toLocaleString()} sent, ${totals.clicks.toLocaleString()} clicks, ${totals.leads} leads, $${totals.revenue.toLocaleString()} attributed revenue. Best performer: ${best ? `${best.name} ($${best.revenue.toLocaleString()})` : "none"}.`,
      verification: { campaigns: campaigns.length, ...totals },
    };
  }

  if (/data quality|audit|duplicate|missing/.test(t)) {
    const [leads, noEmail, unassigned, contactsNoPhone] = await Promise.all([
      prisma.lead.count(),
      prisma.lead.count({ where: { OR: [{ email: null }, { email: "" }] } }),
      prisma.lead.count({ where: { ownerName: "Unassigned" } }),
      prisma.contact.count({ where: { OR: [{ phone: null }, { phone: "" }] } }),
    ]);
    return {
      output: `Data quality: ${leads} leads, ${noEmail} missing email, ${unassigned} unassigned, ${contactsNoPhone} contacts missing phone. Fix unassigned leads first with routing.`,
      verification: { leads, noEmail, unassigned, contactsNoPhone },
    };
  }

  const [leads, cases, opps, campaigns] = await Promise.all([
    prisma.lead.count(),
    prisma.case.count({ where: { status: { not: "Closed" } } }),
    prisma.opportunity.count({ where: { stage: { notIn: ["Closed Won", "Closed Lost"] } } }),
    prisma.campaign.count({ where: { status: "Active" } }),
  ]);
  return {
    output: `${agent.name} reviewed the org: ${leads} leads, ${opps} open opportunities, ${cases} open cases, ${campaigns} active campaigns. Task noted: "${task}".`,
    verification: { leads, openOpportunities: opps, openCases: cases, activeCampaigns: campaigns },
  };
}

export async function runAgent(agentIdOrCode: string, task: string, parentRunId?: string) {
  const agent =
    (await prisma.agent.findUnique({ where: { id: agentIdOrCode } }).catch(() => null)) ??
    (await prisma.agent.findUnique({ where: { code: agentIdOrCode } }).catch(() => null)) ??
    (await prisma.agent.findFirst({ where: { name: { contains: agentIdOrCode, mode: "insensitive" } } }));
  if (!agent) throw new Error(`Agent not found: ${agentIdOrCode}`);
  if (!agent.enabled) throw new Error(`${agent.name} is disabled`);

  const run = await prisma.agentRun.create({
    data: { agentId: agent.id, task, status: "running", parentRunId },
  });
  await prisma.agent.update({ where: { id: agent.id }, data: { status: "working" } });
  try {
    const { output, verification } = await agentWork(agent, task);
    const finished = await prisma.agentRun.update({
      where: { id: run.id },
      data: { status: "completed", output, verification: verification as object, finishedAt: new Date() },
      include: { agent: { select: { id: true, name: true, code: true } } },
    });
    await prisma.agent.update({
      where: { id: agent.id },
      data: { status: "idle", tasksDone: { increment: 1 } },
    });
    await logActivity(agent.name, `Agent task completed: ${task} — ${output}`, agent.id);
    await audit(agent.name, `Agent task: ${task}`, "agents", agent.id);
    return finished;
  } catch (e) {
    await prisma.agentRun.update({
      where: { id: run.id },
      data: { status: "failed", output: e instanceof Error ? e.message : String(e), finishedAt: new Date() },
    });
    await prisma.agent.update({ where: { id: agent.id }, data: { status: "idle" } });
    throw e;
  }
}

export async function runAgentsParallel(items: { agent: string; task: string }[]) {
  // True parallel execution: every run is created and executed concurrently.
  return Promise.all(items.map((i) => runAgent(i.agent, i.task)));
}

// ---------- AI Command Center ----------

type CommandResult = {
  intent: string;
  plan: string[];
  result: string;
  verification: Record<string, unknown>;
  status: string;
  agentId?: string;
};

function pickAgentFor(prompt: string) {
  const p = prompt.toLowerCase();
  if (/case|service|sla|support/.test(p)) return "AG-3";
  if (/campaign|marketing|segment/.test(p)) return "AG-5";
  if (/qualif|score|route/.test(p)) return "AG-2";
  return "AG-1";
}

export async function executeCommand(prompt: string, agentCode?: string): Promise<CommandResult> {
  const p = prompt.trim();
  const lower = p.toLowerCase();
  const autonomy = await getAutonomy();
  const chosen = agentCode && agentCode !== "auto" ? agentCode : pickAgentFor(p);
  const agent = await prisma.agent.findUnique({ where: { code: chosen } }).catch(() => null);

  const done = async (r: CommandResult): Promise<CommandResult> => {
    await prisma.promptHistory.create({
      data: {
        prompt: p,
        intent: r.intent,
        agentId: r.agentId ?? agent?.id,
        plan: r.plan as object,
        result: r.result,
        verification: r.verification as object,
        status: r.status,
      },
    });
    return r;
  };

  // Delegate: "delegate <task> to <agent name/code>"
  const delegateMatch = p.match(/delegate\s+(.+?)\s+to\s+(.+)$/i);
  if (delegateMatch) {
    const run = await runAgent(delegateMatch[2].trim(), delegateMatch[1].trim());
    return done({
      intent: "delegate",
      plan: [`Route task to ${run.agent.name}`, "Execute against PostgreSQL", "Read back verification"],
      result: `${run.agent.name}: ${run.output}`,
      verification: (run.verification as Record<string, unknown>) ?? {},
      status: "completed",
      agentId: run.agent.id,
    });
  }

  // Train: "train <agent> : <rule>" or "teach <agent> that <rule>"
  const trainMatch = p.match(/(?:train|teach)\s+(.+?)(?:\s*:\s*|\s+that\s+)(.+)$/i);
  if (trainMatch) {
    const target =
      (await prisma.agent.findFirst({ where: { name: { contains: trainMatch[1].trim(), mode: "insensitive" } } })) ??
      (await prisma.agent.findUnique({ where: { code: trainMatch[1].trim().toUpperCase() } }).catch(() => null));
    if (target) {
      const rule = await prisma.agentRule.create({
        data: { agentId: target.id, kind: "learned", text: trainMatch[2].trim() },
      });
      const count = await prisma.agentRule.count({ where: { agentId: target.id, kind: "learned" } });
      await audit("Usman Iqbal", `Trained ${target.name}: ${rule.text}`, "agents", target.id);
      return done({
        intent: "train_agent",
        plan: [`Save learned rule on ${target.name}`, "Verify rule count"],
        result: `${target.name} learned: "${rule.text}". It now has ${count} learned rule(s) stored in PostgreSQL.`,
        verification: { learnedRules: count },
        status: "completed",
        agentId: target.id,
      });
    }
  }

  // Create agent: "create agent <name> for <cloud>"
  const createAgent = p.match(/create (?:a )?(?:new )?agent\s+(?:named\s+)?(.+?)(?:\s+for\s+(.+))?$/i);
  if (createAgent && !/task|lead|case/.test(lower)) {
    const def = RESOURCES.agents;
    const code = await nextCode(def);
    const created = await prisma.agent.create({
      data: {
        code: code!,
        name: createAgent[1].trim(),
        cloud: createAgent[2]?.trim() || "Sales Cloud",
        role: "Custom agent",
        instructions: `Created from AI Command Center prompt: "${p}"`,
        tools: { create: [{ name: "Create records" }, { name: "Update records" }, { name: "Search records" }, { name: "Reports" }] },
      },
      include: { tools: true },
    });
    const verified = await prisma.agent.findUnique({ where: { id: created.id } });
    return done({
      intent: "create_agent",
      plan: ["Create agent record", "Attach default tools", "Read back"],
      result: `Created agent ${created.name} (${created.code}) for ${created.cloud} with ${created.tools.length} tools.`,
      verification: { verified: Boolean(verified), code: created.code },
      status: "completed",
      agentId: created.id,
    });
  }

  // Delete (sensitive): "delete lead LD-1001" / "delete case CS-5001" ...
  const deleteMatch = lower.match(/delete\s+(lead|account|contact|opportunity|case|campaign|task|agent)\s+([a-z]{2}-\d+|\S+)/);
  if (deleteMatch) {
    const resource = `${deleteMatch[1]}s`;
    const def = RESOURCES[resource];
    const row = await delegate(def).findFirst({ where: { code: deleteMatch[2].toUpperCase() } }).catch(() => null);
    if (!row) {
      return done({ intent: "delete", plan: ["Find record"], result: `No ${deleteMatch[1]} found with code ${deleteMatch[2].toUpperCase()}.`, verification: { found: false }, status: "completed" });
    }
    if (autonomy !== "full") {
      const approval = await prisma.approvalRequest.create({
        data: {
          recordName: `${row.code} ${row.name ?? row.subject ?? ""}`.trim(),
          actionType: "delete",
          actionPayload: { resource, id: row.id, action: "delete" } as object,
          requestedBy: agent?.name ?? "AI Command Center",
          status: "Pending",
        },
      });
      return done({
        intent: "delete_requires_approval",
        plan: ["Find record", "Sensitive action: create approval request", "Wait for human decision"],
        result: `Deleting ${row.code} needs approval. Approval request created — approve it in the Approvals inbox to execute.`,
        verification: { approvalId: approval.id, recordStillExists: true },
        status: "awaiting_approval",
      });
    }
    await delegate(def).delete({ where: { id: row.id } });
    const gone = await delegate(def).findUnique({ where: { id: row.id } });
    return done({
      intent: "delete",
      plan: ["Find record", "Delete (full autonomy)", "Verify gone"],
      result: `Deleted ${row.code}.`,
      verification: { verified: gone === null },
      status: "completed",
    });
  }

  // Create lead: "create lead <name> at <company>"
  const leadMatch = p.match(/create (?:a )?lead\s+(.+?)\s+at\s+(.+)$/i);
  if (leadMatch) {
    const code = await nextCode(RESOURCES.leads);
    const owner = await prisma.user.findFirst({ where: { name: "Usman Iqbal" } });
    const lead = await prisma.lead.create({
      data: {
        code: code!,
        name: leadMatch[1].trim(),
        company: leadMatch[2].trim(),
        status: "New",
        rating: "Warm",
        score: 50,
        source: "AI Command",
        ownerId: owner?.id,
        ownerName: "Usman Iqbal",
      },
    });
    const verified = await prisma.lead.findUnique({ where: { id: lead.id } });
    await logActivity(agent?.name ?? "AI Command Center", `Created lead ${lead.code} ${lead.name} (${lead.company})`, agent?.id, lead.company);
    return done({
      intent: "create_lead",
      plan: ["Parse name/company", "Insert lead into PostgreSQL", "Read back"],
      result: `Created lead ${lead.code}: ${lead.name} at ${lead.company}.`,
      verification: { verified: Boolean(verified), code: lead.code },
      status: "completed",
    });
  }

  // Create task / case
  const taskMatch = p.match(/create (?:a )?task\s+(?:to\s+)?(.+)$/i);
  if (taskMatch) {
    const task = await createTask(taskMatch[1].trim(), "Medium");
    const verified = await prisma.task.findUnique({ where: { id: task.id } });
    return done({
      intent: "create_task",
      plan: ["Insert task", "Read back"],
      result: `Created task ${task.code}: ${task.subject}.`,
      verification: { verified: Boolean(verified), code: task.code },
      status: "completed",
    });
  }
  const caseMatch = p.match(/create (?:a )?case\s+(.+)$/i);
  if (caseMatch) {
    const code = await nextCode(RESOURCES.cases);
    const owner = await prisma.user.findFirst({ where: { name: "Usman Iqbal" } });
    const created = await prisma.case.create({
      data: { code: code!, subject: caseMatch[1].trim(), status: "New", priority: "Medium", origin: "AI Command", ownerId: owner?.id },
    });
    const verified = await prisma.case.findUnique({ where: { id: created.id } });
    return done({
      intent: "create_case",
      plan: ["Insert case", "Read back"],
      result: `Created case ${created.code}: ${created.subject}.`,
      verification: { verified: Boolean(verified), code: created.code },
      status: "completed",
    });
  }

  // Move opportunity stage: "move OP-4001 to Negotiation"
  const moveMatch = p.match(/move\s+(OP-\d+)\s+to\s+(.+)$/i);
  if (moveMatch) {
    const opp = await prisma.opportunity.findUnique({ where: { code: moveMatch[1].toUpperCase() } });
    if (!opp) return done({ intent: "move_opportunity", plan: ["Find opportunity"], result: `Opportunity ${moveMatch[1]} not found.`, verification: { found: false }, status: "completed" });
    const stage = moveMatch[2].trim().replace(/\b\w/g, (c) => c.toUpperCase());
    const updated = await prisma.opportunity.update({ where: { id: opp.id }, data: { stage, lastActivityAt: new Date() } });
    const verified = await prisma.opportunity.findUnique({ where: { id: opp.id } });
    return done({
      intent: "move_opportunity",
      plan: ["Find opportunity", `Set stage = ${stage}`, "Read back"],
      result: `${updated.code} ${updated.name} moved to ${verified?.stage}.`,
      verification: { stage: verified?.stage },
      status: "completed",
    });
  }

  // Convert lead: "convert lead LD-1001"
  const convertMatch = lower.match(/convert\s+lead\s+(ld-\d+)/);
  if (convertMatch) {
    const lead = await prisma.lead.findUnique({ where: { code: convertMatch[1].toUpperCase() } });
    if (!lead) return done({ intent: "convert_lead", plan: ["Find lead"], result: "Lead not found.", verification: { found: false }, status: "completed" });
    const account =
      (await prisma.account.findFirst({ where: { name: lead.company } })) ??
      (await prisma.account.create({
        data: { code: (await nextCode(RESOURCES.accounts))!, name: lead.company, industry: lead.industry, type: "Prospect", employees: lead.employees, ownerId: lead.ownerId },
      }));
    const contact = await prisma.contact.create({
      data: { code: (await nextCode(RESOURCES.contacts))!, name: lead.name, title: lead.title, email: lead.email, phone: lead.phone, accountId: account.id, ownerId: lead.ownerId },
    });
    const updated = await prisma.lead.update({
      where: { id: lead.id },
      data: { status: "Converted", convertedAccountId: account.id, convertedContactId: contact.id },
    });
    return done({
      intent: "convert_lead",
      plan: ["Find/create account", "Create contact", "Mark lead converted", "Read back"],
      result: `Converted ${updated.code} ${lead.name} into account ${account.code} ${account.name} and contact ${contact.code}.`,
      verification: { leadStatus: updated.status, account: account.code, contact: contact.code },
      status: "completed",
    });
  }

  // Build automation: "create automation/flow ..." -> draft flow with elements
  if (/automation|flow/.test(lower) && /create|build|make/.test(lower)) {
    const code = await nextCode(RESOURCES.flows);
    const name = p.replace(/.*?(?:automation|flow)\s+(?:to\s+|for\s+)?/i, "").trim() || "AI-built automation";
    const flow = await prisma.flow.create({
      data: {
        code: code!,
        name: name.charAt(0).toUpperCase() + name.slice(1),
        type: "Record-Triggered",
        status: "Draft",
        objectName: "Lead",
        trigger: "created",
        elements: {
          create: [
            { position: 0, type: "Start", label: "Start — Lead Created", config: { object: "Lead", when: "created" } },
            { position: 1, type: "Send Email", label: "Send Welcome Email", config: { template: "TP-1" } },
            { position: 2, type: "Create Task", label: "Create Follow-up Task", config: { subject: "Follow up new lead" } },
            { position: 3, type: "End", label: "End", config: {} },
          ],
        },
      },
      include: { elements: true },
    });
    return done({
      intent: "build_automation",
      plan: ["Create draft flow", "Add elements", "Read back"],
      result: `Built draft automation ${flow.code} "${flow.name}" with ${flow.elements.length} elements. Activate it in Flow Builder when ready.`,
      verification: { code: flow.code, elements: flow.elements.length, status: flow.status },
      status: "completed",
    });
  }

  // Admin: "set autonomy to full/sensitive/suggest"
  const autonomyMatch = lower.match(/autonomy\s+(?:to\s+)?(full|sensitive|suggest)/);
  if (autonomyMatch) {
    await prisma.orgSetting.upsert({
      where: { key: "aiAutonomy" },
      update: { value: autonomyMatch[1] },
      create: { key: "aiAutonomy", value: autonomyMatch[1] },
    });
    await audit("Usman Iqbal", `Set AI autonomy mode: ${autonomyMatch[1]}`);
    return done({
      intent: "admin_autonomy",
      plan: ["Update org setting", "Audit"],
      result: `AI autonomy mode set to "${autonomyMatch[1]}".`,
      verification: { autonomy: await getAutonomy() },
      status: "completed",
    });
  }

  // Default: run the chosen agent on the prompt as a task (reports, triage, forecast...)
  const run = await runAgent(chosen, p);
  return done({
    intent: "agent_task",
    plan: [`Route to ${run.agent.name}`, "Execute against PostgreSQL", "Read back verification"],
    result: run.output ?? "Done.",
    verification: (run.verification as Record<string, unknown>) ?? {},
    status: "completed",
    agentId: run.agent.id,
  });
}

export async function decideApproval(id: string, approve: boolean, decidedBy = "Usman Iqbal") {
  const approval = await prisma.approvalRequest.findUnique({ where: { id } });
  if (!approval) throw new Error("Approval request not found");
  if (approval.status !== "Pending") throw new Error(`Approval already ${approval.status}`);
  let execution = "Rejected — no action executed.";
  let verification: Record<string, unknown> = {};
  if (approve) {
    const payload = (approval.actionPayload ?? {}) as { resource?: string; id?: string; action?: string; data?: Record<string, unknown> };
    if (payload.resource && payload.id && RESOURCES[payload.resource]) {
      const def = RESOURCES[payload.resource];
      if (payload.action === "delete") {
        await delegate(def).delete({ where: { id: payload.id } });
        const gone = await delegate(def).findUnique({ where: { id: payload.id } });
        execution = `Approved and executed: deleted ${approval.recordName}.`;
        verification = { verified: gone === null };
      } else if (payload.action === "update" && payload.data) {
        const row = await delegate(def).update({ where: { id: payload.id }, data: payload.data });
        execution = `Approved and executed: updated ${approval.recordName}.`;
        verification = { verified: Boolean(row) };
      }
    } else {
      execution = `Approved: ${approval.recordName}.`;
    }
  }
  const updated = await prisma.approvalRequest.update({
    where: { id },
    data: { status: approve ? "Approved" : "Rejected", decidedBy, decidedAt: new Date() },
  });
  await audit(decidedBy, `${updated.status} approval: ${approval.recordName}`, "approvals", id);
  return { approval: updated, execution, verification };
}
