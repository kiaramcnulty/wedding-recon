import { revalidateTag } from "next/cache";

import { isAdminUser } from "@/lib/auth/admin";
import { checkStripe, STRIPE_CACHE_TAG } from "@/lib/economics/stripe";
import { createClient } from "@/lib/supabase/server";

/**
 * Drops the kept Stripe read, so the next load of the page fetches it again.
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
  try {
    await checkStripe();
  } catch (e) {
    console.error("[economics] Stripe refresh failed", e);
    return new Response(null, { status: 502 });
  }
  revalidateTag(STRIPE_CACHE_TAG, { expire: 0 });
  return new Response(null, { status: 204 });
}
