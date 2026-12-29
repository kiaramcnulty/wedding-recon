import type { SupabaseClient } from "@supabase/supabase-js";

/** Shown, and enforced again on the server, when an entry says nothing. */
export const EMPTY_RECON_ERROR = "Add a price, some notes or a photo";

/**
 * The id of this person's recon on a vendor, if they have any. One entry per
 * author per vendor (migration 0028); a removed one does not count.
 */
export async function findOwnRecon(
  supabase: SupabaseClient,
  userId: string,
  vendorId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("recon_entries")
    .select("id")
    .eq("author_id", userId)
    .eq("vendor_id", vendorId)
    .neq("status", "removed")
    .limit(1)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}
