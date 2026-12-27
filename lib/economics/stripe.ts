import "server-only";

import { unstable_cache } from "next/cache";
import type Stripe from "stripe";

import { getStripe } from "@/lib/stripe/client";
import type { StripeSub, StripeTxn } from "./model";

export interface StripeData {
  txns: StripeTxn[];
  subs: StripeSub[];
  /** A test-mode key (previews, local dev): the revenue is not real. */
  testMode: boolean;
  /** Transactions left out because they did not settle in US dollars. */
  skippedNonUsd: number;
}

/**
 * The SDK default is 80 seconds a try, which would hang the page. Failing fast
 * shows the "Stripe could not be read" notice instead.
 */
const REQUEST = { timeout: 8_000, maxNetworkRetries: 1 };

/**
 * The charge a transaction is about: itself for a payment, the original for a
 * refund or dispute. Needs `source` expanded; null for payouts and fees.
 */
function chargeOf(t: Stripe.BalanceTransaction): string | null {
  const source = t.source;
  if (!source || typeof source === "string") return null;
  if (source.object === "charge") return source.id;
  if ("charge" in source && source.charge)
    return typeof source.charge === "string" ? source.charge : source.charge.id;
  return null;
}

/**
 * Everything the dashboard needs from Stripe, read in one go.
 *
 * Balance transactions rather than invoices: they are the one list that holds
 * charges, refunds, disputes AND the fee Stripe kept, each on the date it
 * happened. Throws on any Stripe error; a partial read would look like a real
 * but smaller number.
 */
async function loadStripeData(): Promise<StripeData> {
  const stripe = getStripe();
  const txns: StripeTxn[] = [];
  let skippedNonUsd = 0;

  const readTxns = async () => {
    for await (const t of stripe.balanceTransactions.list(
      { limit: 100, expand: ["data.source"] },
      REQUEST,
    )) {
      if (t.currency !== "usd") {
        skippedNonUsd++;
        continue;
      }
      txns.push({
        created: t.created,
        amount: t.amount,
        fee: t.fee,
        reporting_category: t.reporting_category,
        charge: chargeOf(t),
      });
    }
  };
  const subs: StripeSub[] = [];
  const readSubs = async () => {
    for await (const s of stripe.subscriptions.list(
      { status: "all", limit: 100 },
      REQUEST,
    )) {
      subs.push({ created: s.created, status: s.status });
    }
  };
  await Promise.all([readTxns(), readSubs()]);

  return {
    txns,
    subs,
    testMode: /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? ""),
    skippedNonUsd,
  };
}

/** Throws if Stripe cannot be read right now. One row, so it is quick. */
export async function checkStripe(): Promise<void> {
  await getStripe().balanceTransactions.list({ limit: 1 }, REQUEST);
}

export const STRIPE_CACHE_TAG = "economics-stripe";
/** Older than this, the page fetches again when it is opened. */
export const STRIPE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The last Stripe read, kept until the refresh route drops it. No `revalidate`
 * on purpose: that would serve the old numbers and refresh unseen, so the page
 * checks `fetchedAt` and shows the refresh instead. Errors are not cached.
 */
export const loadCachedStripeData = unstable_cache(
  async () => ({ ...(await loadStripeData()), fetchedAt: Date.now() }),
  ["economics-stripe-v1"],
  { tags: [STRIPE_CACHE_TAG] },
);
