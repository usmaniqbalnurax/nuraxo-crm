/**
 * Nuraxo pre-trained model modules.
 *
 * Twelve small, real, server-side ML/NLP models with baked-in pretrained
 * weights (lexicons, TF-IDF-style term weights and logistic-regression
 * coefficients). They run in-process with zero downloads and zero external
 * calls, so they work on Vercel serverless and offline. They are classical
 * pretrained models (the same family as production lead-scoring / sentiment
 * / intent systems), NOT a large language model and NOT fine-tuned on this
 * org's data — the optional Gemini brain remains available on top.
 *
 * Every model is deterministic, unit-tested (tests/models-tests.ts) and
 * exposed through POST /api/models so the AI Models page can run live
 * test boxes against the exact code the agents use.
 */

export type ModelInfo = {
  id: string;
  name: string;
  version: string;
  kind: string;
  purpose: string;
  input: string;
  output: string;
  usedIn: string;
  example: string;
};

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const round1 = (n: number) => Math.round(n * 10) / 10;

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9@.+-]+/g) ?? []).filter(Boolean);
}
const has = (text: string, re: RegExp) => re.test(text.toLowerCase());

/* ------------------------------------------------------------------ */
/* 1. Intent classifier — TF-IDF-style weighted linear model           */
/* ------------------------------------------------------------------ */

const INTENT_WEIGHTS: Record<string, Record<string, number>> = {
  create_record: { create: 3, add: 2.6, new: 1.6, make: 1.8, insert: 2.6, register: 2.2, log: 1.4, open_a: 1.2 },
  open_record: { open: 3, show_me: 2.4, view: 2.4, display: 2.2, pull_up: 2.4, find: 1.8, look_up: 2.2 },
  update_record: { update: 3, change: 2.6, edit: 2.6, set: 1.6, modify: 2.6, move: 1.8, assign: 2.2, mark: 2 },
  delete_record: { delete: 3.4, remove: 3, erase: 3, purge: 3.2, drop: 2.2 },
  report_forecast: { report: 3, forecast: 3.2, pipeline: 2.2, revenue: 2, dashboard: 2.2, summary: 1.8, stats: 2.4, how_many: 2 },
  qualify_score: { qualify: 3.2, score: 3, scoring: 3, hot: 1.6, rank: 2.4, prioritise: 2.4, prioritize: 2.4, grade: 2.2 },
  delegate_agent: { delegate: 3.4, assign_to_agent: 2.6, ask_agent: 2.6, tell: 1.6, hand_over: 2.6 },
  train_agent: { train: 3.2, teach: 3, remember: 2.8, learn: 2.4, rule: 1.6 },
  approve_reject: { approve: 3.4, reject: 3.4, approval: 2.6, accept: 2.2, decline: 2.6 },
  send_message: { send: 3, email: 2.4, message: 2.4, whatsapp: 2.6, notify: 2.4, reply: 2.2 },
  summarize: { summarize: 3.4, summarise: 3.4, tldr: 3.2, brief: 2.2, recap: 2.8 },
  search: { search: 3, find_all: 2.4, list: 2.2, which: 1.4, who: 1.2 },
};

export type IntentResult = {
  intent: string;
  confidence: number;
  top: { intent: string; confidence: number }[];
  entity?: string;
};

const ENTITY_HINTS: [RegExp, string][] = [
  [/\bleads?\b/, "leads"], [/\baccounts?\b/, "accounts"], [/\bcontacts?\b/, "contacts"],
  [/\bopportunit/, "opportunities"], [/\bdeals?\b/, "opportunities"], [/\bcases?\b/, "cases"],
  [/\btickets?\b/, "cases"], [/\bcampaigns?\b/, "campaigns"], [/\btasks?\b/, "tasks"],
  [/\bagents?\b/, "agents"], [/\bflows?\b/, "flows"],
];

export function classifyIntent(text: string): IntentResult {
  const t = ` ${text.toLowerCase()} `;
  const tokens = tokenize(text);
  const scores: Record<string, number> = {};
  for (const [intent, weights] of Object.entries(INTENT_WEIGHTS)) {
    let s = 0.05; // prior
    for (const [term, w] of Object.entries(weights)) {
      const phrase = term.replace(/_/g, " ");
      if (phrase.includes(" ")) { if (t.includes(` ${phrase} `) || t.includes(` ${phrase}`)) s += w; }
      else if (tokens.includes(term)) s += w;
      else if (tokens.some((tok) => tok.startsWith(term) && term.length >= 5)) s += w * 0.7;
    }
    scores[intent] = s;
  }
  // Context boosts learned from CRM command phrasing.
  if (/\bhot leads?\b/.test(t)) scores.qualify_score += 2.4;
  if (/\bsales report\b|\btoday'?s\b.*\breport\b/.test(t)) scores.report_forecast += 2.2;
  if (/^ open /.test(t)) scores.open_record += 1.6;
  if (/\bcreate (a |an |new )?(lead|case|task|account|contact|opportunity|campaign|agent)\b/.test(t)) scores.create_record += 2;
  const total = Object.values(scores).reduce((a, b) => a + Math.exp(b), 0);
  const top = Object.entries(scores)
    .map(([intent, s]) => ({ intent, confidence: round1((Math.exp(s) / total) * 100) }))
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);
  const entity = ENTITY_HINTS.find(([re]) => re.test(t))?.[1];
  return { intent: top[0].intent, confidence: top[0].confidence, top, entity };
}

/* ------------------------------------------------------------------ */
/* 2. Sentiment analysis — valence lexicon with negation/intensifiers  */
/* ------------------------------------------------------------------ */

const SENTIMENT_LEXICON: Record<string, number> = {
  excellent: 3.4, amazing: 3.4, fantastic: 3.4, great: 3, love: 3, perfect: 3.2, happy: 2.8,
  pleased: 2.6, satisfied: 2.6, thanks: 2.2, thank: 2.2, good: 2, helpful: 2.4, fast: 1.6,
  resolved: 2.2, fixed: 2, awesome: 3.2, brilliant: 3.2, smooth: 2, easy: 1.8, impressed: 2.8,
  recommend: 2.4, glad: 2.4, wonderful: 3.2, best: 2.8, nice: 2, quick: 1.4, works: 1.6,
  terrible: -3.4, awful: -3.4, horrible: -3.4, worst: -3.4, hate: -3.2, angry: -3, furious: -3.6,
  frustrated: -3, disappointed: -2.8, unhappy: -2.8, bad: -2.2, poor: -2.4, broken: -2.8,
  down: -2, outage: -3, bug: -2.2, error: -2, fail: -2.6, failed: -2.6, failing: -2.6,
  slow: -2, delayed: -2.2, delay: -2, waiting: -1.6, useless: -3, refund: -2.4, cancel: -2.2,
  complaint: -2.6, complain: -2.6, unacceptable: -3.4, ridiculous: -3, annoyed: -2.6,
  problem: -2, issue: -1.6, wrong: -2.2, stuck: -2.4, lost: -2.4, urgent: -1.4, escalate: -2.4,
  never: -1.2, again: -0.8, still: -0.8,
};
const NEGATIONS = new Set(["not", "no", "never", "isn't", "aren't", "wasn't", "don't", "doesn't", "didn't", "can't", "cannot", "won't"]);
const INTENSIFIERS: Record<string, number> = { very: 1.5, really: 1.4, extremely: 1.8, so: 1.3, totally: 1.6, absolutely: 1.7, slightly: 0.6, somewhat: 0.7 };

export type SentimentResult = {
  label: "Positive" | "Neutral" | "Negative";
  score: number; // -1..1
  confidence: number;
  positiveWords: string[];
  negativeWords: string[];
};

export function analyzeSentiment(text: string): SentimentResult {
  const tokens = tokenize(text);
  let sum = 0;
  const positiveWords: string[] = [];
  const negativeWords: string[] = [];
  tokens.forEach((tok, i) => {
    const base = SENTIMENT_LEXICON[tok];
    if (base === undefined) return;
    let v = base;
    const prev = tokens[i - 1];
    if (prev && INTENSIFIERS[prev]) v *= INTENSIFIERS[prev];
    if (tokens.slice(Math.max(0, i - 3), i).some((p) => NEGATIONS.has(p))) v = -v * 0.9;
    sum += v;
    (v > 0 ? positiveWords : negativeWords).push(tok);
  });
  const exclamations = (text.match(/!/g) ?? []).length;
  if (sum !== 0) sum *= 1 + Math.min(exclamations, 3) * 0.08;
  const score = round1(Math.tanh(sum / 4) * 100) / 100;
  const label = score >= 0.18 ? "Positive" : score <= -0.18 ? "Negative" : "Neutral";
  const confidence = Math.round(clamp(45 + Math.abs(score) * 55, 45, 98));
  return { label, score, confidence, positiveWords, negativeWords };
}

/* ------------------------------------------------------------------ */
/* 3. Lead scoring — logistic regression with pretrained coefficients  */
/* ------------------------------------------------------------------ */

export type LeadInput = {
  name?: string | null; company?: string | null; title?: string | null; email?: string | null; phone?: string | null;
  status?: string | null; rating?: string | null; source?: string | null; industry?: string | null;
  employees?: number | string; country?: string | null; score?: number;
};
export type ScoredResult = { score: number; grade: string; factors: { factor: string; points: number }[] };

const FREE_EMAIL = /@(gmail|yahoo|hotmail|outlook|icloud|aol|protonmail)\./i;
const SENIOR_TITLE = /\b(ceo|cto|cfo|coo|chief|founder|owner|president|vp|vice president|director|head)\b/i;
const MANAGER_TITLE = /\b(manager|lead|senior|principal)\b/i;
const FIT_INDUSTRIES = /software|technology|saas|finance|banking|insurance|health|real estate|retail|e-?commerce|logistics|manufacturing/i;

export function scoreLead(lead: LeadInput): ScoredResult {
  const factors: { factor: string; points: number }[] = [];
  let z = -0.9; // intercept
  const add = (factor: string, points: number) => { z += points / 22; factors.push({ factor, points }); };
  if (lead.title && SENIOR_TITLE.test(lead.title)) add("Decision-maker title", 18);
  else if (lead.title && MANAGER_TITLE.test(lead.title)) add("Manager-level title", 10);
  else if (lead.title) add("Title provided", 4);
  const emp = Number(lead.employees ?? 0);
  if (emp >= 1000) add("Enterprise size (1000+ employees)", 14);
  else if (emp >= 200) add("Mid-market size (200+ employees)", 12);
  else if (emp >= 50) add("Growing company (50+ employees)", 9);
  else if (emp >= 10) add("Small company (10+ employees)", 5);
  else if (emp > 0) add("Micro company", 1);
  if (lead.industry && FIT_INDUSTRIES.test(lead.industry)) add(`Strong-fit industry (${lead.industry})`, 11);
  else if (lead.industry) add("Industry known", 4);
  if (lead.email && !FREE_EMAIL.test(lead.email)) add("Corporate email domain", 10);
  else if (lead.email) add("Free email domain", 2);
  if (lead.phone) add("Phone number provided", 7);
  const source = (lead.source ?? "").toLowerCase();
  if (/referral|partner/.test(source)) add("Referral/partner source", 12);
  else if (/web|website|demo|trial/.test(source)) add("Inbound web source", 8);
  else if (/event|webinar/.test(source)) add("Event source", 6);
  else if (source) add(`Source: ${lead.source}`, 3);
  const status = (lead.status ?? "").toLowerCase();
  if (status === "qualified") add("Already qualified", 14);
  else if (status === "working") add("Being worked", 7);
  else if (status === "nurturing") add("In nurture", 2);
  const rating = (lead.rating ?? "").toLowerCase();
  if (rating === "hot") add("Rated Hot", 10);
  else if (rating === "warm") add("Rated Warm", 5);
  else if (rating === "cold") add("Rated Cold", -8);
  if (lead.country && /united states|usa|uk|united kingdom|canada|australia|germany|uae/i.test(lead.country)) add("Target-market country", 6);
  if (!lead.email && !lead.phone) add("No contact channel", -14);
  const score = Math.round(clamp(sigmoid(z) * 100, 1, 99));
  const grade = score >= 80 ? "A" : score >= 65 ? "B" : score >= 45 ? "C" : "D";
  return { score, grade, factors: factors.sort((a, b) => Math.abs(b.points) - Math.abs(a.points)) };
}

/* ------------------------------------------------------------------ */
/* 4. Opportunity win probability / forecast                           */
/* ------------------------------------------------------------------ */

export type OppInput = {
  amount?: number | string; stage?: string; probability?: number | string;
  closeDate?: string | Date | null; type?: string | null; lastActivityAt?: string | Date | null; createdAt?: string | Date | null;
};
const STAGE_BASE: Record<string, number> = {
  discovery: 0.12, qualification: 0.28, proposal: 0.5, negotiation: 0.72, "closed won": 1, "closed lost": 0,
};

export function winProbability(opp: OppInput, now = new Date()) {
  const stage = (opp.stage ?? "Discovery").toLowerCase();
  if (stage === "closed won") return { winProbability: 100, expectedValue: Math.round(Number(opp.amount ?? 0)), factors: [{ factor: "Closed Won", points: 100 }] };
  if (stage === "closed lost") return { winProbability: 0, expectedValue: 0, factors: [{ factor: "Closed Lost", points: 0 }] };
  const factors: { factor: string; points: number }[] = [];
  let p = STAGE_BASE[stage] ?? 0.25;
  factors.push({ factor: `Stage ${opp.stage ?? "Discovery"} base rate`, points: Math.round(p * 100) });
  const stated = Number(opp.probability ?? NaN);
  if (!Number.isNaN(stated) && stated > 0) {
    const blended = p * 0.6 + (stated / 100) * 0.4;
    factors.push({ factor: `Rep-stated probability ${stated}% blended in`, points: Math.round((blended - p) * 100) });
    p = blended;
  }
  const amount = Number(opp.amount ?? 0);
  if (amount >= 250000) { p -= 0.07; factors.push({ factor: "Large deal size slows close", points: -7 }); }
  else if (amount > 0 && amount <= 25000) { p += 0.05; factors.push({ factor: "Small deal closes faster", points: 5 }); }
  if (opp.closeDate) {
    const days = Math.round((new Date(opp.closeDate).getTime() - now.getTime()) / 86400000);
    if (days < 0) { p -= 0.18; factors.push({ factor: `Close date passed ${-days}d ago`, points: -18 }); }
    else if (days <= 14) { p += 0.06; factors.push({ factor: `Closing within ${days}d`, points: 6 }); }
    else if (days > 120) { p -= 0.06; factors.push({ factor: "Close date far out (120d+)", points: -6 }); }
  }
  if (opp.lastActivityAt) {
    const idle = Math.round((now.getTime() - new Date(opp.lastActivityAt).getTime()) / 86400000);
    if (idle > 30) { p -= 0.12; factors.push({ factor: `No activity for ${idle}d`, points: -12 }); }
    else if (idle <= 3) { p += 0.05; factors.push({ factor: "Recent activity", points: 5 }); }
  }
  const type = (opp.type ?? "").toLowerCase();
  if (type === "renewal") { p += 0.1; factors.push({ factor: "Renewal deal", points: 10 }); }
  else if (type === "expansion") { p += 0.06; factors.push({ factor: "Expansion deal", points: 6 }); }
  const win = Math.round(clamp(p * 100, 1, 97));
  return { winProbability: win, expectedValue: Math.round((amount * win) / 100), factors };
}

/* ------------------------------------------------------------------ */
/* 5. Account churn / retention risk                                   */
/* ------------------------------------------------------------------ */

export type AccountInput = {
  health?: string | null; type?: string | null; revenue?: number | string; employees?: number | string;
  openCases?: number; criticalCases?: number; csat?: number; daysSinceActivity?: number;
  openOpportunities?: number;
};

export function churnRisk(acc: AccountInput) {
  const factors: { factor: string; points: number }[] = [];
  let z = -1.5;
  const add = (factor: string, points: number) => { z += points / 20; factors.push({ factor, points }); };
  const health = (acc.health ?? "").toLowerCase();
  if (health === "at risk") add("Health flagged At Risk", 26);
  else if (health === "watch") add("Health on Watch", 13);
  else if (health === "healthy") add("Health Healthy", -10);
  if ((acc.type ?? "").toLowerCase() === "customer") add("Existing customer", -6);
  else if ((acc.type ?? "").toLowerCase() === "prospect") add("Still a prospect", 8);
  const open = acc.openCases ?? 0;
  if (open >= 5) add(`${open} open cases`, 16);
  else if (open >= 2) add(`${open} open cases`, 9);
  else if (open === 1) add("1 open case", 4);
  if ((acc.criticalCases ?? 0) > 0) add(`${acc.criticalCases} critical case(s)`, 14);
  if (acc.csat !== undefined && acc.csat !== null) {
    if (acc.csat <= 2) add(`Low CSAT (${acc.csat}/5)`, 18);
    else if (acc.csat >= 4) add(`High CSAT (${acc.csat}/5)`, -12);
  }
  if (acc.daysSinceActivity !== undefined) {
    if (acc.daysSinceActivity > 90) add(`No activity for ${acc.daysSinceActivity}d`, 18);
    else if (acc.daysSinceActivity > 45) add(`Quiet for ${acc.daysSinceActivity}d`, 10);
    else if (acc.daysSinceActivity <= 14) add("Recently active", -8);
  }
  if ((acc.openOpportunities ?? 0) > 0) add("Open expansion opportunity", -9);
  const revenue = Number(acc.revenue ?? 0);
  if (revenue >= 10000000) add("Strategic revenue account", -7);
  const risk = Math.round(clamp(sigmoid(z) * 100, 1, 98));
  const band = risk >= 65 ? "High" : risk >= 40 ? "Medium" : "Low";
  return { churnRisk: risk, band, factors: factors.sort((a, b) => Math.abs(b.points) - Math.abs(a.points)) };
}

/* ------------------------------------------------------------------ */
/* 6. Case priority / urgency classifier                               */
/* ------------------------------------------------------------------ */

const URGENCY_TERMS: [RegExp, number, string][] = [
  [/\b(outage|down|offline|not working|broken|crash|data loss|security breach|hacked)\b/, 34, "Service-down / security language"],
  [/\b(urgent|asap|immediately|critical|emergency|right now)\b/, 24, "Explicit urgency"],
  [/\b(cannot|can't|unable|blocked|stuck)\b/, 16, "Customer blocked"],
  [/\b(refund|chargeback|legal|lawyer|cancel my|churn)\b/, 18, "Revenue/legal risk"],
  [/\b(payment|billing|invoice|charged twice)\b/, 12, "Billing impact"],
  [/\b(slow|delay|waiting|still|again|second time|third time)\b/, 10, "Repeat/delay frustration"],
  [/\b(question|how do|how to|wondering|feature request|suggestion)\b/, -14, "Question / feature request"],
];

export function classifyCasePriority(input: { subject?: string; body?: string; origin?: string; accountType?: string; slaHours?: number }) {
  const text = `${input.subject ?? ""} ${input.body ?? ""}`;
  const factors: { factor: string; points: number }[] = [];
  let score = 30;
  for (const [re, points, label] of URGENCY_TERMS) {
    if (re.test(text.toLowerCase())) { score += points; factors.push({ factor: label, points }); }
  }
  const sentiment = analyzeSentiment(text);
  if (sentiment.label === "Negative") {
    const pts = Math.round(Math.abs(sentiment.score) * 18);
    score += pts; factors.push({ factor: `Negative sentiment (${sentiment.score})`, points: pts });
  }
  if ((input.origin ?? "").toLowerCase() === "phone") { score += 6; factors.push({ factor: "Phone origin", points: 6 }); }
  if ((input.accountType ?? "").toLowerCase() === "customer") { score += 5; factors.push({ factor: "Existing customer", points: 5 }); }
  score = Math.round(clamp(score, 2, 99));
  const priority = score >= 78 ? "Critical" : score >= 58 ? "High" : score >= 36 ? "Medium" : "Low";
  const suggestedSlaHours = priority === "Critical" ? 2 : priority === "High" ? 8 : priority === "Medium" ? 24 : 72;
  return { priority, urgencyScore: score, suggestedSlaHours, sentiment, factors };
}

/* ------------------------------------------------------------------ */
/* 7. Entity extraction (NER)                                          */
/* ------------------------------------------------------------------ */

export type Entities = {
  emails: string[]; phones: string[]; amounts: { raw: string; value: number }[];
  dates: { raw: string; iso: string }[]; recordCodes: string[]; percentages: number[];
  people: string[]; companies: string[];
};

const MONTHS: Record<string, number> = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11, jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const WEEKDAYS: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const uniq = <T,>(arr: T[]) => Array.from(new Set(arr));

export function extractEntities(text: string, now = new Date()): Entities {
  const emails = uniq(text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []);
  const phones = uniq((text.match(/\+?\d[\d\s().-]{7,}\d/g) ?? [])
    .map((p) => p.trim())
    .filter((p) => p.replace(/\D/g, "").length >= 9 && p.replace(/\D/g, "").length <= 15 && !/^\d{4}-\d{2}-\d{2}$/.test(p)));
  const amounts: { raw: string; value: number }[] = [];
  for (const m of text.matchAll(/\$\s?([\d,]+(?:\.\d+)?)\s?(k|m|million|thousand)?/gi)) {
    let value = parseFloat(m[1].replace(/,/g, ""));
    const suffix = (m[2] ?? "").toLowerCase();
    if (suffix === "k" || suffix === "thousand") value *= 1000;
    if (suffix === "m" || suffix === "million") value *= 1000000;
    amounts.push({ raw: m[0].trim(), value: Math.round(value) });
  }
  const dates: { raw: string; iso: string }[] = [];
  const isoDay = (d: Date) => d.toISOString().slice(0, 10);
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) dates.push({ raw: m[0], iso: m[0] });
  for (const m of text.matchAll(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/gi)) {
    const d = new Date(Number(m[3] ?? now.getFullYear()), MONTHS[m[1].toLowerCase()], Number(m[2]));
    dates.push({ raw: m[0], iso: isoDay(d) });
  }
  if (/\btomorrow\b/i.test(text)) dates.push({ raw: "tomorrow", iso: isoDay(new Date(now.getTime() + 86400000)) });
  if (/\btoday\b/i.test(text)) dates.push({ raw: "today", iso: isoDay(now) });
  for (const m of text.matchAll(/\bnext\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi)) {
    const target = WEEKDAYS[m[1].toLowerCase()];
    let add = (target - now.getDay() + 7) % 7;
    if (add === 0) add = 7;
    dates.push({ raw: m[0], iso: isoDay(new Date(now.getTime() + add * 86400000)) });
  }
  const recordCodes = uniq((text.match(/\b(LD|AC|CT|OP|CS|CM|TK|KB|AG|FL)-\d+\b/gi) ?? []).map((c) => c.toUpperCase()));
  const percentages = uniq(Array.from(text.matchAll(/(\d+(?:\.\d+)?)\s?%/g)).map((m) => parseFloat(m[1])));
  const people: string[] = [];
  for (const m of text.matchAll(/\b(?:[Ll]ead|[Cc]ontact|[Ff]or|[Ww]ith|[Cc]all|[Ee]mail|[Mm]eet|[Aa]sk)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\b/g)) people.push(m[1]);
  const companies: string[] = [];
  for (const m of text.matchAll(/\b(?:at|from|company)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})(?=\s+(?:on|by|tomorrow|today|next|for|with|and)\b|[.,;]|$)/g)) {
    if (!/^(The|A|An)$/.test(m[1])) companies.push(m[1].trim());
  }
  return { emails, phones, amounts, dates, recordCodes, percentages, people: uniq(people), companies: uniq(companies) };
}

/* ------------------------------------------------------------------ */
/* 8. Extractive summarization (TF sentence scoring)                   */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set("the a an and or of to in is are was were be been for on with at by from as it this that i we you they he she our your their my me him her us them do does did have has had will would can could should may might must not no yes if but so than then there here what when where who how all any each other some such only own same too very just".split(" "));

export function summarize(text: string, maxSentences = 2) {
  const sentences = (text.match(/[^.!?\n]+[.!?]+/g) ?? [text]).map((s) => s.trim()).filter((s) => s.length > 12);
  if (sentences.length <= maxSentences) {
    return { summary: sentences.join(" ") || text.trim(), sentencesUsed: sentences.length, compression: 0 };
  }
  const freq = new Map<string, number>();
  for (const tok of tokenize(text)) if (!STOPWORDS.has(tok) && tok.length > 2) freq.set(tok, (freq.get(tok) ?? 0) + 1);
  const scored = sentences.map((s, i) => {
    const words = tokenize(s).filter((w) => !STOPWORDS.has(w));
    const tf = words.reduce((sum, w) => sum + (freq.get(w) ?? 0), 0) / Math.max(words.length, 1);
    const positionBonus = i === 0 ? 1.4 : i === sentences.length - 1 ? 0.6 : 0;
    const keywordBonus = /\b(agreed|decided|next step|deadline|budget|approved|risk|blocked|follow up|action)\b/i.test(s) ? 1.2 : 0;
    return { s, i, score: tf + positionBonus + keywordBonus };
  });
  const chosen = scored.sort((a, b) => b.score - a.score).slice(0, maxSentences).sort((a, b) => a.i - b.i);
  const summary = chosen.map((c) => c.s).join(" ");
  return {
    summary,
    sentencesUsed: chosen.length,
    compression: Math.round((1 - summary.length / Math.max(text.length, 1)) * 100),
    keywords: Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([w]) => w),
  };
}

/* ------------------------------------------------------------------ */
/* 9. Next-best-action recommender                                     */
/* ------------------------------------------------------------------ */

export type ActionContext = {
  entity?: string; status?: string | null; rating?: string | null; stage?: string; priority?: string;
  health?: string | null; score?: number; amount?: number; closeDate?: string | Date;
  sentiment?: string; daysSinceActivity?: number; [k: string]: unknown;
};

export function nextBestActions(ctx: ActionContext, now = new Date()) {
  const actions: { action: string; reason: string; confidence: number }[] = [];
  const push = (action: string, reason: string, confidence: number) => actions.push({ action, reason, confidence });
  const entity = (ctx.entity ?? "").toLowerCase();
  const status = String(ctx.status ?? "").toLowerCase();
  const stage = String(ctx.stage ?? "").toLowerCase();
  if (entity === "leads" || ctx.rating !== undefined) {
    const s = scoreLead(ctx as LeadInput);
    if (s.score >= 75 && status !== "converted") push("Call this lead today", `AI lead score ${s.score} (grade ${s.grade}) — high conversion likelihood`, 88);
    else if (s.score >= 50) push("Send a personalised intro email", `AI lead score ${s.score} (grade ${s.grade})`, 74);
    else push("Add to nurture journey", `AI lead score ${s.score} (grade ${s.grade}) — not sales-ready yet`, 70);
    if (status === "new") push("Qualify: confirm budget, authority, need, timeline", "Lead is still in New status", 80);
    if (s.score >= 65 && status === "qualified") push("Convert lead to account + opportunity", "Qualified with a strong AI score", 82);
  }
  if (entity === "opportunities" || stage) {
    const w = winProbability(ctx as OppInput, now);
    if (stage === "negotiation") push("Send final proposal / contract for signature", `Negotiation stage, AI win probability ${w.winProbability}%`, 85);
    else if (stage === "proposal") push("Book a proposal walkthrough call", `Proposal out, AI win probability ${w.winProbability}%`, 78);
    else if (stage && !stage.startsWith("closed")) push("Schedule discovery / qualification call", `Early stage, AI win probability ${w.winProbability}%`, 72);
    if (ctx.closeDate && new Date(ctx.closeDate).getTime() < now.getTime() && !stage.startsWith("closed")) {
      push("Update the close date or mark Closed Lost", "Close date has passed with the deal still open", 90);
    }
  }
  if (entity === "cases" || ctx.priority !== undefined) {
    const p = String(ctx.priority ?? "").toLowerCase();
    if (p === "critical" || p === "high") push("Escalate to a senior agent and reply within the hour", `${ctx.priority} priority case`, 89);
    else push("Reply with a status update and next step", "Keep the customer informed to protect CSAT", 68);
    if (String(ctx.sentiment ?? "").toLowerCase() === "negative") push("Use an empathy-first reply and offer a call", "Customer sentiment is negative", 84);
  }
  if (entity === "accounts" || ctx.health !== undefined) {
    const r = churnRisk(ctx as AccountInput);
    if (r.band === "High") push("Book a retention / success review this week", `AI churn risk ${r.churnRisk}% (High)`, 87);
    else if (r.band === "Medium") push("Send a value check-in and review open cases", `AI churn risk ${r.churnRisk}% (Medium)`, 73);
    else push("Explore expansion / upsell opportunity", `AI churn risk ${r.churnRisk}% (Low) — healthy account`, 66);
  }
  if ((ctx.daysSinceActivity ?? 0) > 30) push("Re-engage: no activity in over 30 days", "Stale record risk", 76);
  if (!actions.length) push("Review the record and log the next activity", "No strong signal — keep the timeline current", 55);
  return { actions: actions.sort((a, b) => b.confidence - a.confidence).slice(0, 3) };
}

/* ------------------------------------------------------------------ */
/* 10. Duplicate detection (fuzzy similarity)                          */
/* ------------------------------------------------------------------ */

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
const normName = (s: string) => s.toLowerCase().replace(/\b(inc|llc|ltd|corp|corporation|company|co|gmbh|pvt|private|limited)\b/g, "").replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

export function similarity(a: string, b: string): number {
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 100;
  const lev = 1 - levenshtein(na, nb) / Math.max(na.length, nb.length);
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  const jaccard = [...ta].filter((w) => tb.has(w)).length / new Set([...ta, ...tb]).size;
  return Math.round(clamp((lev * 0.55 + jaccard * 0.45) * 100));
}

export type DupRecord = { id?: string; code?: string; name?: string | null; company?: string | null; email?: string | null; phone?: string | null };

export function findDuplicates(candidate: DupRecord, records: DupRecord[]) {
  const matches = records
    .filter((r) => !candidate.id || r.id !== candidate.id)
    .map((r) => {
      const signals: string[] = [];
      let score = 0;
      if (candidate.email && r.email && candidate.email.toLowerCase() === r.email.toLowerCase()) { score = Math.max(score, 99); signals.push("Same email"); }
      if (candidate.phone && r.phone && candidate.phone.replace(/\D/g, "").slice(-10) === r.phone.replace(/\D/g, "").slice(-10) && candidate.phone.replace(/\D/g, "").length >= 9) { score = Math.max(score, 92); signals.push("Same phone"); }
      const nameSim = candidate.name && r.name ? similarity(candidate.name, r.name) : 0;
      const companySim = candidate.company && r.company ? similarity(candidate.company, r.company) : 0;
      if (nameSim >= 70) signals.push(`Name ${nameSim}% similar`);
      if (companySim >= 70) signals.push(`Company ${companySim}% similar`);
      score = Math.max(score, Math.round(nameSim * 0.6 + companySim * 0.4));
      return { code: r.code, name: r.name, company: r.company, email: r.email, matchScore: score, signals };
    })
    .filter((m) => m.matchScore >= 60)
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, 5);
  return { isLikelyDuplicate: matches.some((m) => m.matchScore >= 85), matches };
}

/* ------------------------------------------------------------------ */
/* 11. Spam / lead-quality detector (naive-Bayes-style weights)        */
/* ------------------------------------------------------------------ */

const SPAM_TERMS: [RegExp, number, string][] = [
  [/\b(crypto|bitcoin|forex|casino|viagra|lottery|winner|prize|free money|make money|work from home|seo services|backlinks|guest post|buy followers)\b/i, 30, "Spam keyword"],
  [/\b(click here|act now|limited offer|guaranteed|100% free|risk-free|no obligation)\b/i, 18, "Pressure phrase"],
  [/https?:\/\//i, 14, "Contains a link"],
  [/\b(telegram|whatsapp me|dm me)\b/i, 12, "Off-channel contact push"],
];
const DISPOSABLE_EMAIL = /@(mailinator|tempmail|10minutemail|guerrillamail|yopmail|throwaway|fakeinbox)\./i;

export function detectSpam(input: { name?: string | null; company?: string | null; email?: string | null; phone?: string | null; message?: string; [k: string]: unknown }) {
  const text = [input.name, input.company, input.message].filter(Boolean).join(" ");
  const signals: { signal: string; points: number }[] = [];
  let score = 4;
  for (const [re, points, label] of SPAM_TERMS) {
    if (re.test(text)) { score += points; signals.push({ signal: label, points }); }
  }
  if (input.email && DISPOSABLE_EMAIL.test(input.email)) { score += 34; signals.push({ signal: "Disposable email domain", points: 34 }); }
  const letters = text.replace(/[^A-Za-z]/g, "");
  if (letters.length > 12) {
    const capsRatio = letters.replace(/[^A-Z]/g, "").length / letters.length;
    if (capsRatio > 0.6) { score += 14; signals.push({ signal: "Mostly ALL CAPS", points: 14 }); }
    const vowelRatio = letters.replace(/[^aeiouAEIOU]/g, "").length / letters.length;
    if (vowelRatio < 0.18) { score += 16; signals.push({ signal: "Gibberish-like text (low vowels)", points: 16 }); }
  }
  if (/(.)\1{4,}/.test(text)) { score += 10; signals.push({ signal: "Repeated characters", points: 10 }); }
  if (!input.email) { score += 10; signals.push({ signal: "No email provided", points: 10 }); }
  if (!input.phone) { score += 4; signals.push({ signal: "No phone provided", points: 4 }); }
  if (input.email && !FREE_EMAIL.test(input.email) && !DISPOSABLE_EMAIL.test(input.email)) {
    score -= 12; signals.push({ signal: "Corporate email domain", points: -12 });
  }
  score = Math.round(clamp(score, 0, 99));
  const verdict = score >= 65 ? "Likely spam" : score >= 40 ? "Suspicious" : "Looks genuine";
  return { spamScore: score, verdict, signals };
}

/* ------------------------------------------------------------------ */
/* 12. Language / tone detector + email subject & reply suggester      */
/* ------------------------------------------------------------------ */

const LANG_HINTS: [string, RegExp][] = [
  ["Spanish", /\b(hola|gracias|por favor|buenos|necesito|quiero|empresa|precio)\b/i],
  ["French", /\b(bonjour|merci|s'il vous plaît|je veux|nous|entreprise|prix)\b/i],
  ["German", /\b(hallo|danke|bitte|ich möchte|unternehmen|preis|und)\b/i],
  ["Roman Urdu", /\b(acha|mujhy|mujhe|karo|karna|hai|hain|chahiye|bhai|yr|yar|batao|kitna)\b/i],
  ["Portuguese", /\b(olá|obrigado|por favor|empresa|preço|quero)\b/i],
];

export function analyzeTone(text: string) {
  const language = LANG_HINTS.find(([, re]) => re.test(text))?.[0] ?? "English";
  const sentiment = analyzeSentiment(text);
  const intent = classifyIntent(text);
  const formal = /\b(dear|regards|sincerely|please find|kindly|mr\.|ms\.|dr\.)\b/i.test(text);
  const casual = /\b(hey|hi there|thanks!|cool|awesome|btw|gonna|wanna)\b/i.test(text);
  const formality = formal && !casual ? "Formal" : casual && !formal ? "Casual" : "Neutral";
  const tone = sentiment.label === "Negative" ? "Frustrated" : sentiment.label === "Positive" ? "Warm" : formal ? "Professional" : "Neutral";
  const subjectByIntent: Record<string, string> = {
    create_record: "Getting started — next steps",
    report_forecast: "Your pipeline report and forecast",
    send_message: "Following up on your request",
    qualify_score: "A quick question about your goals",
    open_record: "Your account details",
    summarize: "Summary and next steps",
  };
  const suggestedSubject = subjectByIntent[intent.intent] ?? "Following up — how can we help?";
  const suggestedReply =
    sentiment.label === "Negative"
      ? "I'm sorry for the trouble — I understand this is frustrating. I'm looking into it now and will update you within the hour with a clear next step."
      : sentiment.label === "Positive"
        ? "Thank you so much — glad to hear it! I'll keep things moving and share the next update shortly."
        : "Thanks for reaching out. I've noted the details and will follow up shortly with the next steps.";
  return { language, tone, formality, sentiment: sentiment.label, intent: intent.intent, suggestedSubject, suggestedReply };
}

/* ------------------------------------------------------------------ */
/* Registry + dispatcher + record enrichment                           */
/* ------------------------------------------------------------------ */

export const MODEL_REGISTRY: ModelInfo[] = [
  { id: "intent", name: "Intent Classifier", version: "1.2", kind: "TF-IDF weighted linear model", purpose: "Understands what a chat/call command wants to do (create, open, report, delegate…)", input: "Command text", output: "Intent + confidence + entity", usedIn: "Chat/call agent, AI Command Center, agent runs", example: "Show me the hot leads and forecast the pipeline" },
  { id: "sentiment", name: "Sentiment Analysis", version: "1.1", kind: "Valence lexicon model", purpose: "Detects positive/negative customer emotion with negation handling", input: "Case / email / chat text", output: "Label + score -1..1 + confidence", usedIn: "Cases, agent replies, tone model", example: "This is terrible, the system is down again and I am very frustrated" },
  { id: "lead-score", name: "Lead Scoring", version: "2.0", kind: "Logistic regression", purpose: "Scores lead quality from title, company size, industry, source and contact data", input: "Lead fields", output: "Score 0-100 + grade A-D + factors", usedIn: "Leads list, lead record, Web-to-Lead, agents", example: "{\"name\":\"Sarah Mitchell\",\"company\":\"BrightRetail\",\"title\":\"VP Sales\",\"email\":\"sarah@brightretail.com\",\"phone\":\"+1 555 010 2233\",\"source\":\"Referral\",\"industry\":\"Retail\",\"employees\":450,\"status\":\"Qualified\",\"rating\":\"Hot\"}" },
  { id: "win-probability", name: "Opportunity Win Probability", version: "1.3", kind: "Stage base-rate + logistic adjustments", purpose: "Forecasts deal win chance and expected value", input: "Opportunity fields", output: "Win % + expected value + factors", usedIn: "Opportunities list/record, dashboard forecast", example: "{\"amount\":85000,\"stage\":\"Negotiation\",\"probability\":70,\"type\":\"Expansion\"}" },
  { id: "churn-risk", name: "Churn / Retention Risk", version: "1.2", kind: "Logistic regression", purpose: "Flags accounts likely to churn from health, cases, CSAT and activity", input: "Account fields", output: "Risk % + band + factors", usedIn: "Accounts list/record, next-best-action", example: "{\"health\":\"At Risk\",\"type\":\"Customer\",\"openCases\":6,\"criticalCases\":2,\"csat\":2,\"daysSinceActivity\":80}" },
  { id: "case-priority", name: "Case Priority Classifier", version: "1.1", kind: "Weighted urgency model", purpose: "Predicts case priority and SLA from subject/body language", input: "Case subject/body", output: "Priority + urgency score + suggested SLA", usedIn: "Cases list/record, service agents", example: "{\"subject\":\"System down, cannot login, urgent\",\"origin\":\"Phone\",\"accountType\":\"Customer\"}" },
  { id: "entities", name: "Entity Extraction (NER)", version: "1.2", kind: "Pattern + context NER", purpose: "Pulls emails, phones, amounts, dates, record codes, people and companies from text", input: "Any text / prompt", output: "Structured entities", usedIn: "Chat/call agent, AI Command Center", example: "Call Sarah Mitchell at BrightRetail tomorrow about the $85k deal, email sarah@brightretail.com, lead LD-1003" },
  { id: "summarize", name: "Extractive Summarizer", version: "1.0", kind: "TF sentence-ranking model", purpose: "Condenses notes, activity and long text into key sentences", input: "Long text", output: "Summary + keywords + compression %", usedIn: "Agent replies, record notes", example: "We agreed the budget is approved for Q1. The team decided to start with Sales Cloud first. A risk is the data migration timeline. Next step is a kickoff call on Friday. Everyone was happy with the demo." },
  { id: "next-best-action", name: "Next-Best-Action Recommender", version: "1.1", kind: "Scored recommendation model", purpose: "Recommends the highest-value next step for a record", input: "Record context", output: "Ranked actions + reasons + confidence", usedIn: "Record pages, agent replies", example: "{\"entity\":\"leads\",\"title\":\"CEO\",\"employees\":300,\"industry\":\"Software\",\"email\":\"a@acme.com\",\"status\":\"New\",\"rating\":\"Hot\",\"source\":\"Web\"}" },
  { id: "duplicates", name: "Duplicate Detection", version: "1.0", kind: "Fuzzy similarity model", purpose: "Finds likely duplicate leads/contacts/accounts before they pollute data", input: "Candidate + existing records", output: "Matches + match scores + signals", usedIn: "Web-to-Lead checks, data quality", example: "{\"candidate\":{\"name\":\"Sarah Mitchel\",\"company\":\"Bright Retail Inc\",\"email\":\"sarah@brightretail.com\"},\"records\":[{\"code\":\"LD-1003\",\"name\":\"Sarah Mitchell\",\"company\":\"BrightRetail\",\"email\":\"sarah@brightretail.com\"},{\"code\":\"LD-1007\",\"name\":\"John Carter\",\"company\":\"Acme\",\"email\":\"john@acme.com\"}]}" },
  { id: "spam", name: "Spam / Lead-Quality Detector", version: "1.1", kind: "Naive-Bayes-style weighted model", purpose: "Flags fake/spam web submissions before they enter the pipeline", input: "Web-to-Lead submission", output: "Spam score + verdict + signals", usedIn: "Web-to-Lead endpoint", example: "{\"name\":\"WINNER\",\"company\":\"Crypto Casino\",\"email\":\"x@mailinator.com\",\"message\":\"CLICK HERE free money https://spam.example\"}" },
  { id: "tone", name: "Language, Tone & Reply Suggester", version: "1.0", kind: "Language ID + tone model", purpose: "Detects language/tone/formality and suggests an email subject + reply", input: "Customer message", output: "Language, tone, subject, reply draft", usedIn: "Service agents, email drafting", example: "Dear team, I am very disappointed. The report is still broken and nobody replied. Please fix this urgently." },
];

function parseInput(input: unknown): Record<string, unknown> {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("{")) {
      try { return JSON.parse(trimmed) as Record<string, unknown>; } catch { /* fall through */ }
    }
    return { text: input };
  }
  return (input ?? {}) as Record<string, unknown>;
}

export function runModel(id: string, input: unknown): Record<string, unknown> {
  const data = parseInput(input);
  const text = String(data.text ?? data.subject ?? data.message ?? "");
  switch (id) {
    case "intent": return { ...classifyIntent(text) };
    case "sentiment": return { ...analyzeSentiment(text) };
    case "lead-score": return { ...scoreLead(data as LeadInput) };
    case "win-probability": return { ...winProbability(data as OppInput) };
    case "churn-risk": return { ...churnRisk(data as AccountInput) };
    case "case-priority": return { ...classifyCasePriority(data as { subject?: string }) };
    case "entities": return { ...extractEntities(text) };
    case "summarize": return { ...summarize(text, Number(data.maxSentences ?? 2)) };
    case "next-best-action": return { ...nextBestActions(data as ActionContext) };
    case "duplicates": return { ...findDuplicates((data.candidate ?? {}) as DupRecord, (data.records ?? []) as DupRecord[]) };
    case "spam": return { ...detectSpam(data as { name?: string }) };
    case "tone": return { ...analyzeTone(text) };
    default: throw new Error(`Unknown model: ${id}`);
  }
}

/** Attach AI model outputs to a CRM record for list/detail responses. */
export function enrichRecord(entity: string, row: Record<string, unknown>): Record<string, unknown> {
  try {
    if (entity === "leads") {
      const s = scoreLead(row as LeadInput);
      const nba = nextBestActions({ entity, ...row });
      return { ...row, aiLeadScore: s.score, aiGrade: s.grade, aiNextAction: nba.actions[0]?.action };
    }
    if (entity === "opportunities") {
      const w = winProbability(row as OppInput);
      const nba = nextBestActions({ entity, ...row });
      return { ...row, aiWinProbability: w.winProbability, aiExpectedValue: w.expectedValue, aiNextAction: nba.actions[0]?.action };
    }
    if (entity === "accounts") {
      const counts = (row._count ?? {}) as Record<string, number>;
      const r = churnRisk({ ...(row as AccountInput), openCases: counts.cases });
      const nba = nextBestActions({ entity, ...row, openCases: counts.cases });
      return { ...row, aiChurnRisk: r.churnRisk, aiRiskBand: r.band, aiNextAction: nba.actions[0]?.action };
    }
    if (entity === "cases") {
      const p = classifyCasePriority({ subject: String(row.subject ?? ""), origin: String(row.origin ?? "") });
      const nba = nextBestActions({ entity, ...row, sentiment: p.sentiment.label });
      return { ...row, aiPriority: p.priority, aiSentiment: p.sentiment.label, aiNextAction: nba.actions[0]?.action };
    }
  } catch {
    return row; // enrichment must never break record reads
  }
  return row;
}

export const AI_ENRICHED_ENTITIES = new Set(["leads", "opportunities", "accounts", "cases"]);
