/**
 * Measured evaluation of the 12 pre-trained model modules.
 * Run: npm run test:models  (tsx tests/models-tests.ts)
 * Prints honest accuracy on small hand-labelled sets and asserts sanity.
 */
import {
  MODEL_REGISTRY, runModel, classifyIntent, analyzeSentiment, scoreLead,
  winProbability, churnRisk, classifyCasePriority, extractEntities,
  summarize, nextBestActions, findDuplicates, detectSpam, analyzeTone,
} from "../lib/models";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, extra = "") {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name} ${extra}`); }
}

console.log(`Registry: ${MODEL_REGISTRY.length} models`);
check("12 models registered", MODEL_REGISTRY.length === 12);
for (const m of MODEL_REGISTRY) {
  const out = runModel(m.id, m.example);
  check(`model ${m.id} runs on its example`, out !== null && typeof out === "object" && Object.keys(out).length > 0);
}

// --- Intent accuracy on a labelled set ---
const intentSet: [string, string][] = [
  ["Create a new lead for Sarah Mitchell", "create_record"],
  ["Add a case for the login issue", "create_record"],
  ["Open lead Sarah Mitchell", "open_record"],
  ["Show me account BrightRetail", "open_record"],
  ["Update the opportunity stage to Negotiation", "update_record"],
  ["Change lead status to Qualified", "update_record"],
  ["Delete lead LD-1003", "delete_record"],
  ["Remove this duplicate contact", "delete_record"],
  ["Forecast the pipeline for this quarter", "report_forecast"],
  ["Give me today's sales report", "report_forecast"],
  ["Qualify and score the hot leads", "qualify_score"],
  ["Rank leads by score", "qualify_score"],
  ["Delegate this task to the service agent", "delegate_agent"],
  ["Train the agent: remember to always follow up", "train_agent"],
  ["Approve the pending approval request", "approve_reject"],
  ["Reject that delete approval", "approve_reject"],
  ["Send an email to the customer", "send_message"],
  ["Message the account owner on WhatsApp", "send_message"],
  ["Summarize this case history", "summarize"],
  ["Search for accounts in retail", "search"],
  ["List all open cases", "search"],
  ["Make a new campaign for webinars", "create_record"],
  ["View the contact details", "open_record"],
  ["How many leads do we have, give me stats", "report_forecast"],
];
let intentCorrect = 0;
for (const [text, expected] of intentSet) {
  const got = classifyIntent(text).intent;
  if (got === expected) intentCorrect++;
  else console.log(`    intent miss: "${text}" expected ${expected} got ${got}`);
}
const intentAcc = Math.round((intentCorrect / intentSet.length) * 100);
console.log(`Intent accuracy: ${intentCorrect}/${intentSet.length} = ${intentAcc}%`);
check("intent accuracy >= 80%", intentAcc >= 80);

// --- Sentiment accuracy ---
const sentimentSet: [string, string][] = [
  ["Excellent service, I am very happy, thank you!", "Positive"],
  ["Great product, fast and helpful support", "Positive"],
  ["I love the new dashboard, it is amazing", "Positive"],
  ["The issue is fixed, thanks for the quick help", "Positive"],
  ["Terrible experience, the system is broken again", "Negative"],
  ["I am furious, this outage is unacceptable", "Negative"],
  ["Very disappointed, slow and useless support", "Negative"],
  ["Not good at all, still waiting for a refund", "Negative"],
  ["The meeting is scheduled for Tuesday at 10am", "Neutral"],
  ["Please update the account address to the new office", "Neutral"],
  ["The invoice number is 1042 and the amount is 500", "Neutral"],
  ["Wonderful, perfect onboarding, best CRM we tried", "Positive"],
];
let sentCorrect = 0;
for (const [text, expected] of sentimentSet) {
  const got = analyzeSentiment(text).label;
  if (got === expected) sentCorrect++;
  else console.log(`    sentiment miss: "${text}" expected ${expected} got ${got} (${analyzeSentiment(text).score})`);
}
const sentAcc = Math.round((sentCorrect / sentimentSet.length) * 100);
console.log(`Sentiment accuracy: ${sentCorrect}/${sentimentSet.length} = ${sentAcc}%`);
check("sentiment accuracy >= 80%", sentAcc >= 80);
check("negation flips sentiment", analyzeSentiment("not good").score < 0);

// --- Lead scoring sanity (ordering) ---
const strong = scoreLead({ title: "VP Sales", email: "s@brightretail.com", phone: "+1555010", source: "Referral", industry: "Retail", employees: 450, status: "Qualified", rating: "Hot", country: "United States" });
const weak = scoreLead({ email: "x@gmail.com", source: "Web", employees: 2, rating: "Cold" });
const mid = scoreLead({ title: "Manager", email: "m@acme.com", industry: "Software", employees: 60, source: "Web", status: "Working" });
console.log(`Lead scores: strong=${strong.score} (${strong.grade}) mid=${mid.score} (${mid.grade}) weak=${weak.score} (${weak.grade})`);
check("strong lead scores 75+", strong.score >= 75);
check("weak lead scores under 40", weak.score < 40);
check("scoring order strong > mid > weak", strong.score > mid.score && mid.score > weak.score);

// --- Win probability sanity ---
const late = winProbability({ amount: 85000, stage: "Negotiation", probability: 70, type: "Expansion" });
const early = winProbability({ amount: 85000, stage: "Discovery", probability: 10 });
const overdue = winProbability({ amount: 50000, stage: "Proposal", probability: 50, closeDate: new Date(Date.now() - 20 * 86400000) });
console.log(`Win %: negotiation=${late.winProbability} discovery=${early.winProbability} overdue-proposal=${overdue.winProbability} expectedValue=${late.expectedValue}`);
check("negotiation win% > discovery win%", late.winProbability > early.winProbability);
check("closed won = 100, closed lost = 0", winProbability({ stage: "Closed Won" }).winProbability === 100 && winProbability({ stage: "Closed Lost" }).winProbability === 0);

// --- Churn risk sanity ---
const risky = churnRisk({ health: "At Risk", type: "Customer", openCases: 6, criticalCases: 2, csat: 2, daysSinceActivity: 80 });
const healthy = churnRisk({ health: "Healthy", type: "Customer", openCases: 0, csat: 5, daysSinceActivity: 3, openOpportunities: 1 });
console.log(`Churn risk: at-risk=${risky.churnRisk}% (${risky.band}) healthy=${healthy.churnRisk}% (${healthy.band})`);
check("at-risk account high band", risky.band === "High");
check("healthy account low band", healthy.band === "Low");

// --- Case priority ---
const crit = classifyCasePriority({ subject: "System down, cannot login, urgent outage", origin: "Phone", accountType: "Customer" });
const low = classifyCasePriority({ subject: "Question: how do I export a report?", origin: "Web" });
console.log(`Case priority: outage=${crit.priority} (${crit.urgencyScore}, SLA ${crit.suggestedSlaHours}h) question=${low.priority} (${low.urgencyScore})`);
check("outage case Critical/High", ["Critical", "High"].includes(crit.priority));
check("question case Low/Medium", ["Low", "Medium"].includes(low.priority));

// --- Entities ---
const ent = extractEntities("Call Sarah Mitchell at BrightRetail tomorrow about the $85k deal, email sarah@brightretail.com, phone +1 555 010 2233, lead LD-1003, 70% likely by March 15, 2027");
console.log("Entities:", JSON.stringify(ent));
check("entity email found", ent.emails.includes("sarah@brightretail.com"));
check("entity amount $85k = 85000", ent.amounts.some((a) => a.value === 85000));
check("entity code LD-1003 found", ent.recordCodes.includes("LD-1003"));
check("entity dates found (tomorrow + explicit)", ent.dates.length >= 2);
check("entity person found", ent.people.some((p) => p.includes("Sarah Mitchell")));
check("entity percentage found", ent.percentages.includes(70));

// --- Summarizer ---
const longText = "We agreed the budget is approved for Q1. The team decided to start with Sales Cloud first. A risk is the data migration timeline being tight. Next step is a kickoff call on Friday with the admins. Everyone was happy with the demo and the reporting. The contract signature is expected next week after legal review.";
const sum = summarize(longText, 2);
console.log(`Summary (${sum.compression}% shorter): ${sum.summary}`);
check("summary shorter than input", sum.summary.length < longText.length);
check("summary keeps key decision sentences", /budget|decided|next step/i.test(sum.summary));

// --- Next best action ---
const nbaLead = nextBestActions({ entity: "leads", title: "CEO", employees: 300, industry: "Software", email: "a@acme.com", phone: "123", status: "New", rating: "Hot", source: "Referral" });
const nbaCase = nextBestActions({ entity: "cases", priority: "Critical", sentiment: "Negative" });
console.log("NBA lead:", nbaLead.actions[0], "| NBA case:", nbaCase.actions[0]);
check("NBA returns ranked actions", nbaLead.actions.length >= 2 && nbaLead.actions[0].confidence >= nbaLead.actions[1].confidence);
check("NBA critical case escalates", /escalate/i.test(nbaCase.actions[0].action));

// --- Duplicates ---
const dup = findDuplicates(
  { name: "Sarah Mitchel", company: "Bright Retail Inc", email: "sarah@brightretail.com" },
  [
    { code: "LD-1003", name: "Sarah Mitchell", company: "BrightRetail", email: "sarah@brightretail.com" },
    { code: "LD-1007", name: "John Carter", company: "Acme", email: "john@acme.com" },
  ],
);
const noDup = findDuplicates({ name: "Zara Ahmed", company: "Novatech", email: "zara@novatech.io" }, [
  { code: "LD-1003", name: "Sarah Mitchell", company: "BrightRetail", email: "sarah@brightretail.com" },
]);
console.log("Duplicates:", JSON.stringify(dup));
check("duplicate detected by email", dup.isLikelyDuplicate && dup.matches[0].code === "LD-1003");
check("no false duplicate", !noDup.isLikelyDuplicate);

// --- Spam ---
const spammy = detectSpam({ name: "WINNER", company: "Crypto Casino", email: "x@mailinator.com", message: "CLICK HERE free money https://spam.example" });
const genuine = detectSpam({ name: "Sarah Mitchell", company: "BrightRetail", email: "sarah@brightretail.com", phone: "+1 555 010 2233", message: "We need a CRM demo for our sales team of 40 people." });
console.log(`Spam: spammy=${spammy.spamScore} (${spammy.verdict}) genuine=${genuine.spamScore} (${genuine.verdict})`);
check("spam flagged likely spam", spammy.verdict === "Likely spam");
check("genuine lead looks genuine", genuine.verdict === "Looks genuine");

// --- Tone / language ---
const toneNeg = analyzeTone("Dear team, I am very disappointed. The report is still broken and nobody replied. Please fix this urgently.");
const toneUrdu = analyzeTone("acha bhai mujhy ye kaam kal tak chahiye, batao kitna time lagega");
console.log("Tone:", JSON.stringify(toneNeg), "| Roman Urdu detected as:", toneUrdu.language);
check("tone frustrated + formal", toneNeg.tone === "Frustrated" && toneNeg.formality === "Formal");
check("tone suggests subject + reply", toneNeg.suggestedSubject.length > 3 && toneNeg.suggestedReply.length > 20);
check("roman urdu detected", toneUrdu.language === "Roman Urdu");

console.log(`\nModels test: ${passed} passed, ${failures.length} failed. Intent ${intentAcc}%, sentiment ${sentAcc}%.`);
if (failures.length) { console.error("FAILURES:", failures); process.exit(1); }
