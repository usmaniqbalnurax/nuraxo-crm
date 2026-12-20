import { PLANS } from "@/lib/plans";

export const dynamic = "force-dynamic";

/** Public plan catalog. No payment processing: plans are recorded, not charged. */
export async function GET() {
  return Response.json({
    plans: PLANS,
    note: "Prices in USD per user/month, billed annually. No card is charged in this app.",
  });
}
