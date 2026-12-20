import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d;
};

/**
 * Seeds PostgreSQL with the same demo org as the static Nuraxo CRM
 * (leads, accounts, contacts, opportunities, cases, campaigns, tasks,
 * knowledge, agents, setup, flows, integrations, journeys, segments).
 * Idempotent: safe to run repeatedly (upserts by human code).
 */
async function main() {
  // Roles & profiles
  const roleData = [
    ["RL-1", "CEO", null], ["RL-2", "Sales Manager", "CEO"], ["RL-3", "Sales Rep", "Sales Manager"],
    ["RL-4", "Support Lead", "CEO"], ["RL-5", "Marketing Executive", "Sales Manager"],
  ] as const;
  const roles: Record<string, string> = {};
  for (const [code, name, parent] of roleData) {
    const r = await prisma.role.upsert({
      where: { code },
      update: { name, parentId: parent ? roles[parent] : null },
      create: { code, name, parentId: parent ? roles[parent] : null },
    });
    roles[name] = r.id;
  }
  const profileNames = ["System Administrator", "Standard User", "Sales User", "Service Agent", "Marketing User", "Read Only"];
  const objects = ["leads", "accounts", "contacts", "opportunities", "cases", "campaigns", "tasks", "knowledge"];
  const profiles: Record<string, string> = {};
  for (let i = 0; i < profileNames.length; i++) {
    const name = profileNames[i];
    const p = await prisma.profile.upsert({
      where: { code: `PF-${i + 1}` },
      update: { name, agentCreate: name === "System Administrator" || name === "Sales User", agentRun: name !== "Read Only" },
      create: { code: `PF-${i + 1}`, name, agentCreate: name === "System Administrator" || name === "Sales User", agentRun: name !== "Read Only" },
    });
    profiles[name] = p.id;
    for (const objectName of objects) {
      const full = name === "System Administrator";
      const readOnly = name === "Read Only";
      const scoped =
        (name === "Sales User" && ["leads", "accounts", "contacts", "opportunities", "tasks"].includes(objectName)) ||
        (name === "Service Agent" && ["cases", "knowledge", "accounts", "contacts"].includes(objectName)) ||
        (name === "Marketing User" && ["campaigns", "leads", "contacts"].includes(objectName));
      await prisma.objectPermission.upsert({
        where: { profileId_objectName: { profileId: p.id, objectName } },
        update: {},
        create: {
          profileId: p.id, objectName,
          canCreate: full || scoped, canRead: true, canUpdate: full || scoped,
          canDelete: full, viewAll: full || readOnly, modifyAll: full,
        },
      });
    }
  }

  const userData = [
    ["US-1", "Usman Iqbal", "usman@nuraxtech.com", "System Administrator", "CEO", true, "Founder & CEO", "Executive", "+92 300 1234567", null],
    ["US-2", "Ayesha Khan", "ayesha@nuraxtech.com", "Sales User", "Sales Manager", true, "Sales Manager", "Sales", "+92 321 5550102", "Usman Iqbal"],
    ["US-3", "Bilal Ahmed", "bilal@nuraxtech.com", "Service Agent", "Support Lead", true, "Support Lead", "Service", "+92 333 5550103", "Usman Iqbal"],
    ["US-4", "Fatima Noor", "fatima@nuraxtech.com", "Marketing User", "Marketing Executive", true, "Marketing Executive", "Marketing", "+92 345 5550104", "Ayesha Khan"],
    ["US-5", "Ali Hamza", "ali@nuraxtech.com", "Standard User", "Sales Rep", false, "Sales Representative", "Sales", "+92 300 5550105", "Ayesha Khan"],
  ] as const;
  const users: Record<string, string> = {};
  for (const [code, name, email, profile, role, active, title, department, phone] of userData) {
    const u = await prisma.user.upsert({
      where: { code },
      update: { name, email, username: email, active, title, department, phone, profileId: profiles[profile], roleId: roles[role] },
      create: { code, name, email, username: email, active, title, department, phone, profileId: profiles[profile], roleId: roles[role], lastLoginAt: day(0) },
    });
    users[name] = u.id;
  }
  for (const [code, , , , , , , , , manager] of userData) {
    if (manager) await prisma.user.update({ where: { code }, data: { managerId: users[manager] } });
  }
  const owner = (name: string) => users[name];

  const permSets = [
    ["PS-1", "Agent Builder", "Create and train AI agents in Agent Studio", ["Usman Iqbal", "Ayesha Khan"]],
    ["PS-2", "Data Export", "Export reports and list views to CSV", ["Usman Iqbal"]],
    ["PS-3", "Case Manager", "Close and escalate cases for any owner", ["Bilal Ahmed"]],
  ] as const;
  for (const [code, name, description, assigned] of permSets) {
    const ps = await prisma.permissionSet.upsert({ where: { code }, update: { name, description }, create: { code, name, description } });
    for (const n of assigned) {
      await prisma.userPermissionSet.upsert({
        where: { userId_permissionSetId: { userId: users[n], permissionSetId: ps.id } },
        update: {}, create: { userId: users[n], permissionSetId: ps.id },
      });
    }
  }
  for (const [name, type, description, members] of [
    ["Sales Team", "Public Group", "All sales users", ["Ayesha Khan", "Ali Hamza"]],
    ["Service Team", "Public Group", "Support agents", ["Bilal Ahmed"]],
    ["New Lead Queue", "Queue", "Unassigned web leads", ["Ayesha Khan", "Bilal Ahmed"]],
    ["Tier 1 Support", "Queue", "First-response cases", ["Bilal Ahmed", "Fatima Noor"]],
  ] as const) {
    const g = await prisma.group.upsert({
      where: { name_type: { name, type } }, update: { description },
      create: { name, type, description },
    });
    for (const m of members) {
      await prisma.groupMember.upsert({
        where: { groupId_userId: { groupId: g.id, userId: users[m] } },
        update: {}, create: { groupId: g.id, userId: users[m] },
      });
    }
  }

  // Accounts / contacts
  const accountData = [
    ["AC-2001", "Brightpath Health", "Healthcare", "Customer", 48000000, 640, "Chicago, US", "+1 312 555 0100", "Usman Iqbal", "Healthy"],
    ["AC-2002", "Carter Logistics", "Logistics", "Prospect", 12500000, 180, "Dallas, US", "+1 214 555 0101", "Usman Iqbal", "Watch"],
    ["AC-2003", "FinEdge Capital", "Finance", "Customer", 96000000, 920, "London, UK", "+44 20 7946 010", "Ayesha Khan", "Healthy"],
    ["AC-2004", "Ross & Co. Law", "Legal", "Customer", 8400000, 85, "New York, US", "+1 646 555 0102", "Ayesha Khan", "Healthy"],
    ["AC-2005", "Osei Retail Group", "Retail", "Prospect", 31000000, 450, "Manchester, UK", "+44 161 496 010", "Usman Iqbal", "At Risk"],
    ["AC-2006", "Northwind Traders", "Wholesale", "Customer", 22000000, 260, "Toronto, CA", "+1 416 555 0103", "Bilal Ahmed", "Healthy"],
    ["AC-2007", "Apex Fitness Clubs", "Fitness", "Customer", 6700000, 210, "Austin, US", "+1 512 555 0104", "Bilal Ahmed", "Watch"],
    ["AC-2008", "Summit Real Estate", "Real Estate", "Partner", 54000000, 380, "Denver, US", "+1 303 555 0105", "Usman Iqbal", "Healthy"],
  ] as const;
  const accounts: Record<string, string> = {};
  for (const [code, name, industry, type, revenue, employees, city, phone, own, health] of accountData) {
    const a = await prisma.account.upsert({
      where: { code },
      update: { name, industry, type, revenue, employees, city, phone, health, ownerId: owner(own) },
      create: { code, name, industry, type, revenue, employees, city, phone, health, ownerId: owner(own) },
    });
    accounts[name] = a.id;
  }
  const contactData = [
    ["CT-3001", "Sarah Mitchell", "Brightpath Health", "VP of Operations", "sarah@brightpathhealth.com", "+1 312 555 0142", "Usman Iqbal"],
    ["CT-3002", "Mark Thompson", "Brightpath Health", "IT Director", "mark@brightpathhealth.com", "+1 312 555 0143", "Usman Iqbal"],
    ["CT-3003", "James Carter", "Carter Logistics", "Founder & CEO", "james@carterlogistics.com", "+1 214 555 0198", "Usman Iqbal"],
    ["CT-3004", "Priya Nair", "FinEdge Capital", "Head of CRM", "priya@finedgecap.com", "+44 20 7946 031", "Ayesha Khan"],
    ["CT-3005", "Emily Ross", "Ross & Co. Law", "Managing Partner", "emily@rosscolaw.com", "+1 646 555 0173", "Ayesha Khan"],
    ["CT-3006", "David Osei", "Osei Retail Group", "E-commerce Director", "david@oseiretail.com", "+44 161 496 022", "Usman Iqbal"],
    ["CT-3007", "Nina Kowalski", "Northwind Traders", "Sales Manager", "nina@northwind.ca", "+1 416 555 0181", "Bilal Ahmed"],
    ["CT-3008", "Chris Evans", "Apex Fitness Clubs", "Owner", "chris@apexfitness.com", "+1 512 555 0190", "Bilal Ahmed"],
    ["CT-3009", "Laura Bennett", "Summit Real Estate", "Broker of Record", "laura@summitre.com", "+1 303 555 0112", "Usman Iqbal"],
    ["CT-3010", "Omar Farouk", "FinEdge Capital", "Chief Technology Officer", "omar@finedgecap.com", "+44 20 7946 045", "Ayesha Khan"],
  ] as const;
  const contacts: Record<string, string> = {};
  for (const [code, name, account, title, email, phone, own] of contactData) {
    const c = await prisma.contact.upsert({
      where: { code },
      update: { name, title, email, phone, accountId: accounts[account], ownerId: owner(own) },
      create: { code, name, title, email, phone, accountId: accounts[account], ownerId: owner(own) },
    });
    contacts[name] = c.id;
  }

  const leadData = [
    ["LD-1001", "Sarah Mitchell", "Brightpath Health", "VP of Operations", "sarah@brightpathhealth.com", "+1 312 555 0142", "New", "Hot", 88, "Web", "Healthcare", 640, "Usman Iqbal", -2],
    ["LD-1002", "James Carter", "Carter Logistics", "Founder & CEO", "james@carterlogistics.com", "+1 214 555 0198", "Working", "Warm", 72, "Referral", "Logistics", 180, "Usman Iqbal", -6],
    ["LD-1003", "Priya Nair", "FinEdge Capital", "Head of CRM", "priya@finedgecap.com", "+44 20 7946 031", "New", "Hot", 91, "Webinar", "Finance", 920, "Ayesha Khan", -1],
    ["LD-1004", "Tom Becker", "Becker Manufacturing", "Plant Manager", "tom@beckermfg.com", "+1 513 555 0117", "New", "Cold", 34, "Trade Show", "Manufacturing", 2400, "Unassigned", -9],
    ["LD-1005", "Emily Ross", "Ross & Co. Law", "Managing Partner", "emily@rosscolaw.com", "+1 646 555 0173", "Qualified", "Hot", 84, "Website Chat", "Legal", 85, "Ayesha Khan", -4],
    ["LD-1006", "David Osei", "Osei Retail Group", "E-commerce Director", "david@oseiretail.com", "+44 161 496 022", "Working", "Warm", 67, "LinkedIn", "Retail", 450, "Usman Iqbal", -7],
    ["LD-1007", "Maria Gomez", "Gomez Dental Clinics", "Owner", "maria@gomezdental.com", "+1 305 555 0164", "New", "Warm", 58, "Web", "Healthcare", 60, "Bilal Ahmed", -3],
    ["LD-1008", "Kevin Doyle", "Doyle Construction", "Operations Director", "kevin@doylebuilds.com", "+1 718 555 0129", "Nurturing", "Cold", 29, "Cold Outreach", "Construction", 310, "Unassigned", -14],
    ["LD-1009", "Aisha Rahman", "Rahman Education", "COO", "aisha@rahmanedu.com", "+1 929 555 0155", "New", "Hot", 79, "Webinar", "Education", 520, "Usman Iqbal", -1],
    ["LD-1010", "Lucas Meyer", "Meyer Software", "CTO", "lucas@meyersoft.io", "+49 30 555 018", "Working", "Warm", 63, "Partner", "Technology", 140, "Ayesha Khan", -5],
  ] as const;
  for (const [code, name, company, title, email, phone, status, rating, score, source, industry, employees, own, created] of leadData) {
    const country = phone.startsWith("+44") ? "United Kingdom" : phone.startsWith("+49") ? "Germany" : "United States";
    const data = { name, company, title, email, phone, status, rating, score, source, industry, employees, country, ownerName: own, ownerId: own === "Unassigned" ? null : owner(own) };
    await prisma.lead.upsert({ where: { code }, update: data, create: { code, ...data, createdAt: day(created) } });
  }

  const oppData = [
    ["OP-4001", "Brightpath — Sales Cloud Rollout", "Brightpath Health", 145000, "Proposal", 65, 18, "Usman Iqbal", "New Business"],
    ["OP-4002", "FinEdge — Service Cloud + AI Agents", "FinEdge Capital", 268000, "Negotiation", 80, 9, "Ayesha Khan", "Expansion"],
    ["OP-4003", "Carter Logistics — Custom CRM", "Carter Logistics", 72000, "Qualification", 30, 34, "Usman Iqbal", "New Business"],
    ["OP-4004", "Ross & Co — Intake Automation", "Ross & Co. Law", 48000, "Proposal", 60, 15, "Ayesha Khan", "New Business"],
    ["OP-4005", "Osei Retail — Marketing Cloud", "Osei Retail Group", 96000, "Discovery", 20, 45, "Usman Iqbal", "New Business"],
    ["OP-4006", "Northwind — Renewal + Support Plan", "Northwind Traders", 58500, "Negotiation", 85, 6, "Bilal Ahmed", "Renewal"],
    ["OP-4007", "Apex Fitness — Member Journey Build", "Apex Fitness Clubs", 34000, "Qualification", 35, 27, "Bilal Ahmed", "Expansion"],
    ["OP-4008", "Summit RE — Agentforce-style Agents", "Summit Real Estate", 182000, "Discovery", 25, 52, "Usman Iqbal", "New Business"],
    ["OP-4009", "Brightpath — Data Migration Phase 2", "Brightpath Health", 67000, "Closed Won", 100, -11, "Usman Iqbal", "Expansion"],
    ["OP-4010", "FinEdge — Reporting Overhaul", "FinEdge Capital", 41000, "Closed Won", 100, -24, "Ayesha Khan", "Expansion"],
  ] as const;
  for (const [code, name, account, amount, stage, probability, close, own, type] of oppData) {
    const data = { name, amount, stage, probability, closeDate: day(close), type, accountId: accounts[account], ownerId: owner(own), lastActivityAt: day(-2) };
    await prisma.opportunity.upsert({ where: { code }, update: data, create: { code, ...data } });
  }

  const caseData = [
    ["CS-5001", "Dashboard not refreshing for clinic managers", "Brightpath Health", "Mark Thompson", "Working", "High", "Email", "Bilal Ahmed", -1, 8, null],
    ["CS-5002", "Email-to-case creating duplicate cases", "FinEdge Capital", "Priya Nair", "New", "Critical", "Phone", "Usman Iqbal", 0, 4, null],
    ["CS-5003", "How do we add a new sales region?", "Northwind Traders", "Nina Kowalski", "New", "Low", "Web", "Ayesha Khan", -2, 48, null],
    ["CS-5004", "Campaign emails landing in spam folder", "Apex Fitness Clubs", "Chris Evans", "Escalated", "High", "Email", "Usman Iqbal", -3, 8, null],
    ["CS-5005", "User locked out after password reset", "Ross & Co. Law", "Emily Ross", "Working", "Medium", "Chat", "Bilal Ahmed", -1, 24, null],
    ["CS-5006", "Opportunity stage history report missing", "Summit Real Estate", "Laura Bennett", "New", "Medium", "Web", "Ayesha Khan", -4, 24, null],
    ["CS-5007", "Mobile app sync delay for field team", "Carter Logistics", "James Carter", "Working", "High", "Phone", "Usman Iqbal", -2, 8, null],
    ["CS-5008", "Bulk import failed on 4,000 contacts", "Osei Retail Group", "David Osei", "Closed", "Medium", "Email", "Bilal Ahmed", -8, 24, 5],
    ["CS-5009", "Great onboarding session — thank you!", "Brightpath Health", "Sarah Mitchell", "Closed", "Low", "Email", "Ayesha Khan", -6, 48, 5],
  ] as const;
  for (const [code, subject, account, contact, status, priority, origin, own, created, slaHours, csat] of caseData) {
    const data = { subject, status, priority, origin, slaHours, csat, accountId: accounts[account], contactId: contacts[contact], ownerId: owner(own) };
    await prisma.case.upsert({ where: { code }, update: data, create: { code, ...data, createdAt: day(created) } });
  }

  const campaignData = [
    ["CM-6001", "Q1 CRM Health Check — Webinar", "Webinar", "Active", 8500, 12400, 5210, 1480, 186, 94000, -16, "Ayesha Khan"],
    ["CM-6002", "Inactive Customers Win-Back", "Email", "Draft", 3200, 0, 0, 0, 0, 0, 5, "Usman Iqbal"],
    ["CM-6003", "Salesforce Admin Tips — Newsletter", "Email", "Active", 1500, 8900, 4020, 960, 74, 38000, -30, "Usman Iqbal"],
    ["CM-6004", "Service Cloud ROI — LinkedIn Ads", "Paid Social", "Active", 12000, 46000, 0, 2310, 142, 121000, -21, "Bilal Ahmed"],
    ["CM-6005", "New Year Automation Challenge", "Email Journey", "Completed", 5000, 15200, 7310, 2140, 263, 158000, -75, "Ayesha Khan"],
    ["CM-6006", "FYP Demo Day — Nuraxo Launch", "Event", "Planned", 2000, 0, 0, 0, 0, 0, 12, "Usman Iqbal"],
  ] as const;
  for (const [code, name, type, status, budget, sent, opens, clicks, leads, revenue, start, own] of campaignData) {
    const data = { name, type, status, budget, sent, opens, clicks, leads, revenue, startDate: day(start), ownerId: owner(own) };
    await prisma.campaign.upsert({ where: { code }, update: data, create: { code, ...data } });
  }

  const taskData = [
    ["TK-7001", "Call Sarah Mitchell — proposal walkthrough", "Brightpath Health", "Not Started", "High", 0, "Usman Iqbal"],
    ["TK-7002", "Send FinEdge contract redlines", "FinEdge Capital", "In Progress", "High", 1, "Ayesha Khan"],
    ["TK-7003", "Prepare Carter Logistics discovery deck", "Carter Logistics", "Not Started", "Medium", 2, "Usman Iqbal"],
    ["TK-7004", "Follow up Osei Retail after demo", "Osei Retail Group", "Not Started", "Medium", -1, "Usman Iqbal"],
    ["TK-7005", "Review Apex campaign deliverability", "Apex Fitness Clubs", "In Progress", "High", 0, "Bilal Ahmed"],
    ["TK-7006", "Weekly pipeline forecast review", "Sales Cloud", "Not Started", "Low", 3, "Usman Iqbal"],
    ["TK-7007", "Close Northwind renewal paperwork", "Northwind Traders", "In Progress", "High", 4, "Bilal Ahmed"],
    ["TK-7008", "Draft win-back email copy", "Marketing Cloud", "Completed", "Medium", -2, "Ayesha Khan"],
  ] as const;
  for (const [code, subject, relatedName, status, priority, due, own] of taskData) {
    const data = { subject, relatedName, status, priority, dueDate: day(due), ownerId: owner(own) };
    await prisma.task.upsert({ where: { code }, update: data, create: { code, ...data } });
  }

  const kbData = [
    ["KB-8001", "How to reset a locked user account", "Admin", 1840, 96, "Go to Setup → Users, open the user record and click Reset Password. The user receives a secure reset link valid for 24 hours."],
    ["KB-8002", "Fixing campaign emails landing in spam", "Marketing", 1325, 91, "Check SPF, DKIM and DMARC alignment, warm up new sending IPs gradually, and remove inactive subscribers older than 180 days."],
    ["KB-8003", "Email-to-Case duplicate prevention", "Service", 980, 94, "Enable thread-ID matching in Service Setup so replies attach to the original case instead of creating new ones."],
    ["KB-8004", "Building a sales pipeline report", "Sales", 2210, 98, "Create an Opportunity report grouped by Stage, sum Amount, and add a Close Date filter for the current quarter."],
    ["KB-8005", "Lead scoring model explained", "Sales", 760, 89, "Scores combine firmographic fit, engagement and recency. 75+ is Hot and should be worked within 24 hours."],
    ["KB-8006", "SLA policies by case priority", "Service", 640, 92, "Critical: first response 1h, resolution 4h. High: 2h / 8h. Medium: 8h / 24h. Low: 24h / 48h."],
  ] as const;
  for (const [code, title, category, views, helpful, body] of kbData) {
    await prisma.knowledgeArticle.upsert({ where: { code }, update: { title, category, views, helpful, body }, create: { code, title, category, views, helpful, body } });
  }

  const agentData = [
    ["AG-1", "Nuraxo Sales Agent", "Sales Cloud", "Pipeline & lead specialist", "#0066ff", "Act with approval", 128,
      "Qualify leads fast, keep the pipeline honest, and never let a hot lead wait more than a day. Draft follow-ups in a warm, human tone.",
      ["Score leads", "Convert leads", "Create tasks", "Draft emails", "Forecast", "Build automations", "Administer CRM", "Train agents", "Delete records", "Send emails"],
      ["Hot leads (score 75+) get a same-day call task.", "Opportunities with no activity in 14 days are flagged at risk."]],
    ["AG-2", "Lead Qualification Agent", "Sales Cloud", "Scoring & routing", "#0b827c", "Fully autonomous", 342,
      "Score every new lead on fit, engagement and recency. Route hot leads to the right owner and start nurture for cold ones.",
      ["Score leads", "Convert leads", "Create tasks"],
      ["Healthcare and Finance leads from webinars convert best.", "Companies under 50 employees go to the SMB queue."]],
    ["AG-3", "Case Resolution Agent", "Service Cloud", "Triage & suggested replies", "#b25e09", "Act with approval", 517,
      "Triage new cases by urgency and account value, watch SLA clocks, and draft accurate replies grounded in the knowledge base.",
      ["Triage cases", "Suggest replies", "Summarize cases", "Create tasks"],
      ["Critical cases on customer accounts escalate immediately.", "Always cite a knowledge article in suggested replies."]],
    ["AG-4", "Service Agent", "Service Cloud", "Customer care copilot", "#6b3fa0", "Suggest only", 203,
      "Summarize case history before every reply, detect unhappy customers early, and protect CSAT.",
      ["Summarize cases", "Suggest replies", "Triage cases"],
      ["CSAT below 4 triggers a manager callback task."]],
    ["AG-5", "Campaign Agent", "Marketing Cloud", "Journeys & segments", "#ba0517", "Act with approval", 96,
      "Build precise audience segments, draft campaign copy that sounds human, and report performance with clear next steps.",
      ["Build segments", "Draft campaigns", "Draft emails", "Reports"],
      ["Win-back offers work best with a free CRM health check.", "Never email contacts inactive for 180+ days without re-permission."]],
    ["AG-6", "Marketing Agent", "Marketing Cloud", "Analytics & content", "#0176d3", "Suggest only", 74,
      "Watch open and click rates, spot fatigue, and recommend subject-line and send-time improvements.",
      ["Reports", "Build segments", "Draft campaigns"],
      ["Tuesday 10 AM sends get the highest open rate."]],
  ] as const;
  const agentIds: Record<string, string> = {};
  for (const [code, name, cloud, role, color, autonomy, tasksDone, instructions, tools, training] of agentData) {
    const a = await prisma.agent.upsert({
      where: { code },
      update: { name, cloud, role, color, autonomy, instructions, canAdmin: code === "AG-1", canDelete: code === "AG-1" },
      create: { code, name, cloud, role, color, autonomy, instructions, tasksDone, canAdmin: code === "AG-1", canDelete: code === "AG-1" },
    });
    agentIds[code] = a.id;
    for (const tool of [...tools, "Create records", "Update records", "Assign records", "Search records", "Reports"]) {
      await prisma.agentTool.upsert({
        where: { agentId_name: { agentId: a.id, name: tool } }, update: {}, create: { agentId: a.id, name: tool },
      });
    }
    for (const text of training) {
      const exists = await prisma.agentRule.findFirst({ where: { agentId: a.id, text } });
      if (!exists) await prisma.agentRule.create({ data: { agentId: a.id, kind: "training", text } });
    }
  }

  for (const [code, name, criteria, members] of [
    ["SG-1", "Hot Leads — Last 30 Days", "Lead score ≥ 75 AND created ≤ 30 days", 4],
    ["SG-2", "Inactive Customers (90+ days)", "Customer accounts with no activity in 90 days", 3],
    ["SG-3", "Healthcare Decision Makers", "Industry = Healthcare AND title contains VP/Owner/COO", 2],
    ["SG-4", "Open Case Customers", "Accounts with 1+ open High/Critical cases", 4],
  ] as const) {
    await prisma.segment.upsert({ where: { code }, update: { name, criteria, members }, create: { code, name, criteria, members } });
  }

  const journeys = [
    ["New Lead Welcome Journey", "Active", "Lead created (Web)", "412 entered · 38% converted",
      [["Entry", "Web-to-Lead form"], ["Wait", "1 hour"], ["Email", "Welcome + health check offer"], ["Decision", "Opened email?"], ["WhatsApp", "Friendly nudge"], ["Task", "Sales follow-up call"]]],
    ["Inactive Customer Win-Back", "Active", "Segment: inactive 90+ days", "96 entered · 21% reactivated",
      [["Entry", "Win-back segment"], ["Email", "We miss you + free audit"], ["Wait", "3 days"], ["Email", "Case study: FinEdge"], ["Decision", "Clicked?"], ["Agent", "Campaign Agent drafts offer"]]],
    ["Case Closed → CSAT Survey", "Active", "Case status = Closed", "1,204 entered · CSAT 4.8/5",
      [["Entry", "Case closed"], ["Wait", "2 hours"], ["Email", "CSAT survey"], ["Decision", "Score < 4?"], ["Task", "Manager callback"], ["End", "Thank-you note"]]],
    ["Webinar Nurture", "Draft", "Webinar registered", "Not launched yet",
      [["Entry", "Registration"], ["Email", "Reminder + calendar invite"], ["Email", "Recording + slides"], ["Agent", "Score & route hot leads"], ["Task", "Book demo call"]]],
  ] as const;
  for (const [name, status, entry, stats, steps] of journeys) {
    const existing = await prisma.journey.findFirst({ where: { name } });
    if (!existing) {
      await prisma.journey.create({
        data: { name, status, entry, stats, steps: { create: steps.map(([type, label], position) => ({ type, label, position })) } },
      });
    }
  }

  const flowData = [
    ["FL-1", "Lead Welcome & Follow-up", "Record-Triggered", "Active", 3, "Lead", "created", null, 148,
      [["Start", "Start — Lead Created"], ["Decision", "Is Hot Lead? (Score ≥ 75)"], ["Send Email", "Send Welcome Email"], ["Run Agent Task", "Lead Qualification Agent Scores Lead"], ["Create Task", "Create Follow-up Call Task"], ["End", "End"]]],
    ["FL-2", "Case Escalation", "Record-Triggered", "Active", 2, "Case", "created", null, 37,
      [["Start", "Start — Case Created"], ["Decision", "Critical Priority?"], ["Send WhatsApp", "WhatsApp Alert to Duty Manager"], ["Update Records", "Set Status = Working"], ["Create Task", "SLA Watch Task"], ["End", "End"]]],
    ["FL-3", "Opportunity Closed Won", "Record-Triggered", "Active", 1, "Opportunity", "updated", null, 12,
      [["Start", "Start — Opportunity Updated"], ["Send Email", "Thank-You Email"], ["Create Task", "Onboarding Kickoff Task"], ["Make Webhook", "Notify Make.com Scenario"], ["End", "End"]]],
    ["FL-4", "Inactive Customer Win-back", "Scheduled", "Active", 2, "Account", "scheduled", "Weekly · Monday 9:00 AM", 9,
      [["Start", "Start — Weekly Schedule"], ["Get Records", "Get Inactive Accounts"], ["Send Email", "Win-Back Email"], ["Wait", "Wait 3 Days"], ["Send WhatsApp", "WhatsApp Nudge"], ["End", "End"]]],
    ["FL-5", "New Account Onboarding", "Screen", "Draft", 1, "Account", "screen", null, 0,
      [["Start", "Start — Screen Flow"], ["Screen", "Onboarding Details Screen"], ["Create Task", "Schedule Kickoff Call"], ["End", "End"]]],
  ] as const;
  for (const [code, name, type, status, version, objectName, trigger, schedule, runsCount, elements] of flowData) {
    const flow = await prisma.flow.upsert({
      where: { code },
      update: { name, type, status, version, objectName, trigger, schedule },
      create: { code, name, type, status, version, objectName, trigger, schedule, runsCount },
    });
    const count = await prisma.flowElement.count({ where: { flowId: flow.id } });
    if (count === 0) {
      await prisma.flowElement.createMany({
        data: elements.map(([elType, label], position) => ({ flowId: flow.id, type: elType, label, position, config: {} })),
      });
    }
  }

  for (const [code, name, channel, subject, body] of [
    ["TP-1", "Welcome Email", "Email", "Welcome to Nuraxtech", "Hi {{first_name}}, welcome aboard. Your whole business, visible on one dashboard."],
    ["TP-2", "Thank-You / Win-Back Email", "Email", "Thank you from Nuraxtech", "Hi {{first_name}}, thank you for choosing Nuraxtech. Innovate. Build. Elevate."],
    ["TP-3", "Case Received", "Email", "We received your case", "Hi {{first_name}}, your case {{case_code}} is with our team."],
    ["TP-4", "Critical Case WhatsApp Alert", "WhatsApp", null, "Critical case {{case_code}} needs attention now."],
    ["TP-5", "Win-Back WhatsApp Nudge", "WhatsApp", null, "Hi {{first_name}}, we miss you. Book a free CRM health check."],
  ] as const) {
    await prisma.emailTemplate.upsert({ where: { code }, update: { name, channel, subject, body }, create: { code, name, channel, subject, body } });
  }

  for (const [key, name, description, color] of [
    ["email", "Email — Gmail / Outlook / Zoho / SMTP", "Connect your own mailbox to send CRM email, templates and automations.", "#0176d3"],
    ["whatsapp", "WhatsApp Business API", "Send WhatsApp messages, templates and automations from records.", "#2e844a"],
    ["make", "Make.com", "Trigger Make scenarios from CRM events via webhook.", "#6b3fa0"],
    ["webhooks", "Webhooks", "Outgoing webhooks for any CRM event.", "#444444"],
    ["zapier", "Zapier", "Connect 6,000+ apps with Zaps.", "#b25e09"],
    ["slack", "Slack", "Post CRM alerts to Slack channels.", "#4a154b"],
    ["sheets", "Google Sheets", "Sync reports and lists to Sheets.", "#0b827c"],
    ["stripe", "Stripe", "Payments and invoices on opportunities.", "#635bff"],
    ["twilio", "Twilio", "SMS and voice from Service Cloud.", "#ba0517"],
  ] as const) {
    await prisma.integration.upsert({ where: { key }, update: { name, description, color }, create: { key, name, description, color } });
  }

  for (const [code, name, objectName, approverName] of [
    ["AP-1", "Discount Approval > 20%", "Opportunity", "Usman Iqbal"],
    ["AP-2", "Campaign Budget > $10K", "Campaign", "Ayesha Khan"],
  ] as const) {
    await prisma.approvalProcess.upsert({ where: { code }, update: { name, objectName, approverName }, create: { code, name, objectName, approverName } });
  }
  const pendingSeed = await prisma.approvalRequest.findFirst({ where: { recordName: "FinEdge — Service Cloud + AI Agents" } });
  if (!pendingSeed) {
    const proc = await prisma.approvalProcess.findUnique({ where: { code: "AP-1" } });
    await prisma.approvalRequest.create({
      data: { processId: proc?.id, recordName: "FinEdge — Service Cloud + AI Agents", actionType: "manual", requestedBy: "Ayesha Khan", status: "Pending" },
    });
  }

  for (const [objectName, access] of [
    ["leads", "Private"], ["accounts", "Public Read Only"], ["contacts", "Controlled by Parent"],
    ["opportunities", "Private"], ["cases", "Public Read/Write"], ["campaigns", "Public Read Only"],
  ] as const) {
    await prisma.sharingSetting.upsert({ where: { objectName }, update: { access }, create: { objectName, access } });
  }

  const settings: Record<string, unknown> = {
    company: { name: "Nuraxtech", address: "Lahore, Pakistan", fiscal: "April", currency: "USD — US Dollar", timezone: "(GMT+05:00) Pakistan Time", language: "English", businessHours: "Mon–Sat, 9:00 AM – 6:00 PM PKT" },
    branding: { color: "#0066ff", navy: "#000a4d" },
    security: { minLength: 8, complexity: "Letters + numbers + symbol", expiryDays: 90, lockout: 5, sessionHours: 8, mfa: true },
    aiAutonomy: "sensitive",
    currentUser: "Usman Iqbal",
  };
  for (const [key, value] of Object.entries(settings)) {
    await prisma.orgSetting.upsert({ where: { key }, update: {}, create: { key, value: value as object } });
  }

  const setupItems: [string, string, string, string][] = [
    ["workflowRules", "Hot Lead Alert", "Lead rating = Hot → email owner", "Active"],
    ["workflowRules", "Case Aging Alert", "Case open 48h → notify manager", "Active"],
    ["escalationRules", "Critical SLA Escalation", "Critical case at 75% SLA → duty manager", "Active"],
    ["escalationRules", "High Priority Escalation", "High case untouched 4h → Support Lead", "Active"],
    ["autoResponse", "Web Lead Auto-Response", "Template: Welcome Email", "Active"],
    ["autoResponse", "Web Case Auto-Response", "Template: Case Received", "Active"],
    ["customLabels", "Welcome_Message", "Welcome to Nuraxo CRM", "en"],
    ["customLabels", "Slogan", "Innovate. Build. Elevate.", "en"],
    ["duplicateRules", "Lead Email Duplicate", "Block leads with same email", "Active"],
    ["duplicateRules", "Account Name Match", "Warn on similar account names", "Active"],
    ["recordTypes", "Enterprise Opportunity", "Opportunities over $100K", "Opportunity"],
    ["recordTypes", "Support Case", "Standard service case", "Case"],
    ["pageLayouts", "Lead Layout", "Highlights + Details + Activity", "Lead"],
    ["pageLayouts", "Case Console Layout", "Feed + SLA + Knowledge", "Case"],
    ["triggers", "LeadTrigger", "Before insert: score lead", "Lead"],
    ["triggers", "CaseTrigger", "After update: SLA check", "Case"],
    ["lightningPages", "Sales Home Page", "KPIs, pipeline, tasks, agent activity", "Home"],
    ["lightningPages", "Service Console Page", "Cases, SLA, knowledge", "Console"],
  ];
  for (const [category, name, description, members] of setupItems) {
    const exists = await prisma.setupItem.findFirst({ where: { category, name } });
    if (!exists) await prisma.setupItem.create({ data: { category, name, description, members } });
  }

  for (const [code, name, objectName, formula, error] of [
    ["VR-1", "Opportunity Amount Positive", "opportunities", "r.amount <= 0", "Opportunity amount must be greater than zero."],
    ["VR-2", "Lead Email Required Format", "leads", "r.email && r.email.indexOf('@') < 0", "Enter a valid lead email address."],
  ] as const) {
    await prisma.validationRule.upsert({ where: { code }, update: { name, objectName, formula, error }, create: { code, name, objectName, formula, error } });
  }

  if ((await prisma.activity.count()) === 0) {
    await prisma.activity.createMany({
      data: [
        { actorName: "Case Resolution Agent", isAgent: true, agentId: agentIds["AG-3"], text: "Triaged case CS-5002 as Critical and started the 4-hour SLA clock.", relatedName: "FinEdge Capital" },
        { actorName: "Usman Iqbal", text: "Moved Brightpath — Sales Cloud Rollout to Proposal ($145K).", relatedName: "Brightpath Health" },
        { actorName: "Lead Qualification Agent", isAgent: true, agentId: agentIds["AG-2"], text: "Scored Priya Nair (FinEdge Capital) 91 — Hot. Same-day follow-up task created.", relatedName: "FinEdge Capital" },
        { actorName: "Ayesha Khan", text: "Logged a call with Emily Ross — intake automation scope confirmed.", relatedName: "Ross & Co. Law" },
        { actorName: "Campaign Agent", isAgent: true, agentId: agentIds["AG-5"], text: "Q1 Webinar campaign passed 180 leads; recommended a second session.", relatedName: "Marketing Cloud" },
      ],
    });
  }
  if ((await prisma.auditLog.count()) === 0) {
    await prisma.auditLog.createMany({
      data: [
        { actorName: "Usman Iqbal", action: "Activated Flow: Lead Welcome & Follow-up (v3)" },
        { actorName: "Usman Iqbal", action: "Created user Fatima Noor (Marketing User)" },
        { actorName: "Ayesha Khan", action: "Updated Lead assignment rules" },
      ],
    });
  }
  if ((await prisma.loginHistory.count()) === 0) {
    await prisma.loginHistory.createMany({
      data: [
        { userId: users["Usman Iqbal"], userName: "Usman Iqbal", ip: "203.0.113.14", status: "Success", browser: "Chrome / Windows" },
        { userId: users["Ayesha Khan"], userName: "Ayesha Khan", ip: "203.0.113.22", status: "Success", browser: "Chrome / macOS" },
        { userId: users["Bilal Ahmed"], userName: "Bilal Ahmed", ip: "198.51.100.9", status: "Success", browser: "Edge / Windows" },
        { userId: users["Ali Hamza"], userName: "Ali Hamza", ip: "192.0.2.44", status: "Failed — invalid password", browser: "Firefox / Linux" },
      ],
    });
  }
  if ((await prisma.orgNote.count()) === 0) {
    await prisma.orgNote.create({
      data: { body: "FYP demo notes:\n• Show Sales → Service → Marketing clouds from the App Launcher.\n• Run two agents in parallel from Mission Control.\n• Create a brand-new agent live and give it a task." },
    });
  }

  // Default admin login (password stored only as a scrypt hash, never in plain text)
  const ADMIN_HASH = "scrypt$8Xkf5LzBSYnehJhukoxcyg==$6sPX+mVkjJGu7fGQ7/Mjh0C7JxOcGbxUgGr+8F0ROOG/12fICFtwu77dwiNbAxs/1rNsEuQuOjKeMRmqfx8ZKA==";
  await prisma.user.upsert({
    where: { email: "usmaniqbal580@gmail.com" },
    update: { passwordHash: ADMIN_HASH, plan: "Premium", active: true, profileId: profiles["System Administrator"], roleId: roles["CEO"] },
    create: {
      code: "US-ADMIN", name: "Usman Iqbal", username: "usmaniqbal580@gmail.com", email: "usmaniqbal580@gmail.com",
      title: "Founder & CEO", department: "Executive", company: "Nuraxtech", active: true,
      passwordHash: ADMIN_HASH, plan: "Premium", planStartedAt: new Date(),
      profileId: profiles["System Administrator"], roleId: roles["CEO"],
    },
  });

  const counts = {
    users: await prisma.user.count(), leads: await prisma.lead.count(), accounts: await prisma.account.count(),
    contacts: await prisma.contact.count(), opportunities: await prisma.opportunity.count(), cases: await prisma.case.count(),
    campaigns: await prisma.campaign.count(), tasks: await prisma.task.count(), agents: await prisma.agent.count(),
    flows: await prisma.flow.count(), integrations: await prisma.integration.count(),
  };
  console.log("Seed complete:", counts);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
