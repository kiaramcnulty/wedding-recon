import "server-only";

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
 * Everything the dashboard needs from Stripe, read live on each load.
 *
 * Balance transactions rather than invoices: they are the one list that holds
 * charges, refunds, disputes AND the fee Stripe kept, each on the date it
 * happened. Throws on any Stripe error; a partial read would look like a real
 * but smaller number.
 */
export async function loadStripeData(): Promise<StripeData> {
  const stripe = getStripe();
  const txns: StripeTxn[] = [];
  let skippedNonUsd = 0;

  const readTxns = async () => {
    for await (const t of stripe.balanceTransactions.list(
      { limit: 100 },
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
