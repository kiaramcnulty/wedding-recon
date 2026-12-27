import { revalidateTag } from "next/cache";

import { isAdminUser } from "@/lib/auth/admin";
import { checkReceipts } from "@/lib/economics/receipts";
import { checkStripe, STRIPE_CACHE_TAG } from "@/lib/economics/stripe";
import { createClient } from "@/lib/supabase/server";

/** Google scripts can be slow to start. */
export const maxDuration = 60;

/**
 * Looks for new email receipts, and drops the kept Stripe read so the next load
 * of the page fetches it again.
 * Checks Stripe first: if it is down, the old numbers are better than none.
 *
 * A route, not a Server Action: an action sends the re-rendered page back in
 * its own response, and with a slow Stripe read in it the browser often stayed
 * on "Fetching" for good. The caller reloads the page instead.
 */
export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!(await isAdminUser(supabase, user?.id)))
    return new Response(null, { status: 404 });
  const [stripe, receipts] = await Promise.allSettled([
    checkStripe(),
    checkReceipts(),
  ]);
  if (receipts.status === "rejected") {
    // Not recorded, so reloading would only start this again.
    console.error("[economics] receipt check not saved", receipts.reason);
    return new Response(null, { status: 500 });
  }
  if (stripe.status === "rejected") {
    console.error("[economics] Stripe refresh failed", stripe.reason);
    return new Response(null, { status: 502 });
  }
  revalidateTag(STRIPE_CACHE_TAG, { expire: 0 });
  return new Response(null, { status: 204 });
}
