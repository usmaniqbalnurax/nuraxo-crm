/**
 * Nuraxo CRM plan catalog.
 * Pricing benchmarked against Salesforce US list prices researched 20 Dec 2026
 * (Starter $25 / Pro $100 / Core $195 per user/month, billed annually).
 * No payment processing is wired up anywhere in the app: choosing a plan at
 * registration records the plan only, no card is charged.
 */

export type PlanName = "Basic" | "Standard" | "Premium";

export type PlanLimits = {
  maxUsers: number;
  maxAgents: number;
  clouds: string[];
};

export type Plan = {
  name: PlanName;
  price: number; // USD per user / month
  currency: "USD";
  billing: string;
  tagline: string;
  features: string[];
  limits: PlanLimits;
};

export const PLANS: Plan[] = [
  {
    name: "Basic",
    price: 25,
    currency: "USD",
    billing: "per user/month, billed annually",
    tagline: "For small teams getting their sales pipeline organised.",
    features: [
      "Sales Cloud: leads, accounts, contacts, opportunities",
      "Up to 5 users",
      "Up to 2 AI agents",
      "Basic automation",
      "Community support",
    ],
    limits: { maxUsers: 5, maxAgents: 2, clouds: ["Sales"] },
  },
  {
    name: "Standard",
    price: 100,
    currency: "USD",
    billing: "per user/month, billed annually",
    tagline: "For growing teams that need sales and service together.",
    features: [
      "Sales Cloud + Service Cloud (cases, knowledge, SLA)",
      "Up to 25 users",
      "Up to 6 AI agents",
      "Flows and integrations",
      "Email support",
    ],
    limits: { maxUsers: 25, maxAgents: 6, clouds: ["Sales", "Service"] },
  },
  {
    name: "Premium",
    price: 195,
    currency: "USD",
    billing: "per user/month, billed annually",
    tagline: "The full agentic CRM for teams that want everything.",
    features: [
      "Sales, Service and Marketing Clouds + Agent Studio",
      "Unlimited users",
      "Unlimited AI agents",
      "Approvals and advanced automation",
      "Priority support",
    ],
    limits: {
      maxUsers: 999,
      maxAgents: 999,
      clouds: ["Sales", "Service", "Marketing", "Agent Studio"],
    },
  },
];

export function isValidPlan(value: unknown): value is PlanName {
  return value === "Basic" || value === "Standard" || value === "Premium";
}

/** Limits for a stored plan string; unknown/legacy values fall back to Basic. */
export function planLimits(plan: string | null | undefined): PlanLimits {
  const found = PLANS.find((p) => p.name === plan) ?? PLANS[0];
  return { ...found.limits, clouds: [...found.limits.clouds] };
}

export function planByName(plan: string | null | undefined): Plan {
  return PLANS.find((p) => p.name === plan) ?? PLANS[0];
}
