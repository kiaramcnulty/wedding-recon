"use server";

import { captureServer } from "@/lib/analytics/posthog-server";
import { markMapFresh } from "@/lib/map/fresh-server";
import { createClient } from "@/lib/supabase/server";
import { normalizeRegion } from "@/lib/normalize-region";
import { MANUAL_LOCATION_ERROR } from "@/lib/vendor/manual-entry";
import { EMPTY_RECON_ERROR, findOwnRecon } from "@/lib/recon-entry";
import { usesServiceRegion } from "@/lib/constants/categories";
import type { VendorType, ReconType } from "@/lib/constants/categories";
import { vendorPath as toVendorPath } from "@/lib/vendors/slug";
import { revalidateVendorPage } from "@/lib/vendors/revalidate";

export interface CreateReconInput {
  // Vendor resolution — exactly one of these scenarios applies:
  /** Pre-resolved vendor id (user came from hub "Add Recon" button) */
  vendorId?: string;
  /** Google Places data (user selected from autocomplete) */
  placeId?: string;
  placeName?: string;
  placeAddress?: string;
  placeCity?: string;
  placeRegion?: string;
  placeLat?: number | null;
  placeLng?: number | null;
  placeWebsite?: string;
  /** Manual entry (location geocoded client-side and required) */
  manualName?: string;
  manualCity?: string;
  manualAddress?: string | null;
  manualRegion?: string | null;
  manualLat?: number | null;
  manualLng?: number | null;

  /**
   * The page the add form was opened from (`from`). Either the vendor page
   * itself, carrying its own `from`, or another page such as the Hub.
   */
  returnTo?: string;

  // Common vendor metadata
  vendorType: VendorType;

  // Recon entry fields
  reconType: ReconType;
  collectedMonth: number;
  collectedYear: number;
  priceText?: string;
  priceDetails?: string;
  serviceRegion?: string;
  notes?: string;

  /**
   * Photos already compressed + uploaded to Storage client-side (see
   * lib/recon-upload.ts); we only record their paths here. Image bytes never
   * pass through this action.
   */
  media?: { path: string; thumbPath: string | null; mediumPath?: string | null }[];
}

/**
 * What a save came to. Returned, never thrown: production masks the message of
 * an error thrown from a Server Action, so the form could not show it.
 */
export type CreateReconResult =
  | { ok: true; href: string }
  /** The author already has recon on this vendor; one entry each (0028). */
  | { ok: false; reason: "duplicate"; entryId: string }
  | { ok: false; reason: "error"; message: string };

const fail = (message: string): CreateReconResult => ({ ok: false, reason: "error", message });
const SAVE_FAILED = "We couldn't save your recon. Please try again.";

/**
 * Server Action: resolve canonical vendor, insert the recon entry, record its
 * (already-uploaded) media, auto-save the vendor to the hub, then return
 * the vendor page URL. The form navigates, not a redirect() here: it first has
 * to step back past its own history entries (see use-step-history.ts).
 *
 * Photos are compressed and uploaded to Storage client-side (see
 * lib/recon-upload.ts); this action receives only their storage paths in
 * `input.media`, so image bytes never hit the Server Action body limit.
 */
export async function createRecon(input: CreateReconInput): Promise<CreateReconResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return fail("Please sign in to save your recon.");

  // The form asks for this too; an action is callable without the form.
  const hasContent =
    [input.priceText, input.priceDetails, input.notes].some((t) => t?.trim()) ||
    (input.media ?? []).some((m) => m.path);
  if (!hasContent) return fail(EMPTY_RECON_ERROR);

  // ── 1. Resolve canonical vendor id ───────────────────────────────────────
  let vendorId = input.vendorId;

  if (!vendorId) {
    if (input.placeId) {
      // --- Google Places path: upsert by google_place_id ---
      const { data: existing } = await supabase
        .from("vendors")
        .select("id")
        .eq("google_place_id", input.placeId)
        .maybeSingle();

      if (existing) {
        vendorId = existing.id as string;
      } else {
        // Build location EWKT string if coords present
        const locationEwkt =
          input.placeLng != null && input.placeLat != null
            ? `SRID=4326;POINT(${input.placeLng} ${input.placeLat})`
            : null;

        const { data: inserted, error } = await supabase
          .from("vendors")
          .insert({
            name: input.placeName ?? "",
            vendor_type: input.vendorType,
            google_place_id: input.placeId,
            address_text: input.placeAddress ?? null,
            city: input.placeCity ?? null,
            region: normalizeRegion(input.placeRegion),
            location: locationEwkt,
            website: input.placeWebsite ?? null,
            source: "google",
            created_by: user.id,
          })
          .select("id")
          .single();

        if (error) {
          console.error("[createRecon] vendor insert failed:", error.message);
          return fail(SAVE_FAILED);
        }
        vendorId = inserted.id as string;
      }
    } else {
      // --- Manual entry path: soft-dedup by name + city ---
      const name = (input.manualName ?? "").trim();
      const city = (input.manualCity ?? "").trim();

      if (!name) return fail("Vendor name is required");
      // A vendor with no point cannot be found: not on the Explore map, not in
      // vendor search. The form blocks this too, but an action is callable
      // without the form. See lib/vendor/manual-entry.ts.
      if (input.manualLat == null || input.manualLng == null) {
        return fail(MANUAL_LOCATION_ERROR);
      }

      // Blank city has to match a NULL city, not the empty string: `ilike` on
      // "" never matches NULL, so the dedup silently missed every existing
      // city-less row and created a duplicate instead.
      const dedup = supabase.from("vendors").select("id").ilike("name", name);
      const { data: existing } = await (city
        ? dedup.ilike("city", city)
        : dedup.is("city", null)
      ).maybeSingle();

      if (existing) {
        vendorId = existing.id as string;
      } else {
        // Manual entries now carry a geocoded location so they appear on the map.
        const locationEwkt =
          input.manualLng != null && input.manualLat != null
            ? `SRID=4326;POINT(${input.manualLng} ${input.manualLat})`
            : null;

        const { data: inserted, error } = await supabase
          .from("vendors")
          .insert({
            name,
            vendor_type: input.vendorType,
            city: city || null,
            address_text: input.manualAddress ?? (city || null),
            region: normalizeRegion(input.manualRegion),
            source: "user",
            created_by: user.id,
            location: locationEwkt,
          })
          .select("id")
          .single();

        if (error) {
          console.error("[createRecon] vendor insert failed:", error.message);
          return fail(SAVE_FAILED);
        }
        vendorId = inserted.id as string;
      }
    }
  }

  if (!vendorId) return fail(SAVE_FAILED);

  // The vendor's own type wins over the one the form sent, which only sets it
  // for a vendor created above. The slug is set by the database on insert
  // (migration 0052), so look it up rather than guess it. A miss falls back to
  // the id, which the vendor page redirects: one extra hop, never a dead end.
  const { data: vendorRow } = await supabase
    .from("vendors")
    .select("slug, vendor_type")
    .eq("id", vendorId)
    .maybeSingle();
  const vendorType = (vendorRow?.vendor_type as VendorType | undefined) ?? input.vendorType;

  const ownEntryId = await findOwnRecon(supabase, user.id, vendorId);
  if (ownEntryId) return { ok: false, reason: "duplicate", entryId: ownEntryId };

  // ── 2. Insert recon_entry ─────────────────────────────────────────────────
  const { data: reconEntry, error: reconError } = await supabase
    .from("recon_entries")
    .insert({
      vendor_id: vendorId,
      author_id: user.id,
      recon_type: input.reconType,
      recon_collected_month: input.collectedMonth,
      recon_collected_year: input.collectedYear,
      price_text: input.priceText?.trim() || null,
      price_details: input.priceDetails?.trim() || null,
      // A venue has no service region; the form can still hold one typed
      // before the vendor type was changed.
      service_region: usesServiceRegion(vendorType)
        ? input.serviceRegion?.trim() || null
        : null,
      notes: input.notes?.trim() || null,
      status: "active",
    })
    .select("id")
    .single();

  if (reconError) {
    // Unique violation: another tab saved first.
    if (reconError.code === "23505") {
      const entryId = await findOwnRecon(supabase, user.id, vendorId);
      if (entryId) return { ok: false, reason: "duplicate", entryId };
    }
    console.error("[createRecon] recon insert failed:", reconError.message);
    return fail(SAVE_FAILED);
  }
  const reconId = reconEntry.id as string;

  // ── 3. Record uploaded media → recon_media rows ───────────────────────────
  // Photos were compressed + uploaded client-side; we just persist their paths.
  const mediaRows = (input.media ?? [])
    .filter((m) => m.path)
    .map((m) => ({
      recon_entry_id: reconId,
      storage_path: m.path,
      thumb_path: m.thumbPath,
      medium_path: m.mediumPath ?? null,
      media_type: "image",
    }));

  if (mediaRows.length > 0) {
    let { error: mediaError } = await supabase
      .from("recon_media")
      .insert(mediaRows);
    // Before migration 0053 is applied the column does not exist, and PostgREST
    // rejects the whole insert (PGRST204), which would drop the photos. Retry
    // without it; the medium file is in storage and the backfill can link it.
    if (mediaError?.code === "PGRST204" && mediaError.message.includes("medium_path")) {
      ({ error: mediaError } = await supabase
        .from("recon_media")
        .insert(
          mediaRows.map((r) => ({
            recon_entry_id: r.recon_entry_id,
            storage_path: r.storage_path,
            thumb_path: r.thumb_path,
            media_type: r.media_type,
          })),
        ));
    }
    if (mediaError) {
      // Non-fatal: the recon still publishes even if media rows fail.
      console.error(`[createRecon] recon_media insert failed:`, mediaError.message);
    }
  }

  // ── 4. Auto-save vendor to hub (ignore conflict) ──────────────────────────
  await supabase
    .from("saved_vendors")
    .upsert({ user_id: user.id, vendor_id: vendorId }, { onConflict: "user_id,vendor_id" });

  // ── 5. Conversion event ───────────────────────────────────────────────────
  // Server-side: a server event can't be ad-blocked. This is the single choke point for BOTH the normal submit and
  // the guest-resume path (both call createRecon). No-ops without a PostHog key.
  await captureServer(user.id, "recon_saved", {
    vendor_type: vendorType,
    photo_count: input.media?.length ?? 0,
  });

  // The map is CDN-cached for an hour; let this couple see their new vendor /
  // recon count there now rather than in an hour (lib/map/fresh.ts).
  await markMapFresh();

  // ── 6. Where to land: the vendor page ─────────────────────────────────────
  // Keep the return context so the vendor page back button still reaches
  // Explore/Hub: reuse the vendor URL when the form came from it, otherwise
  // hand the origin page on as its `from`. Internal paths only.
  const returnTo =
    input.returnTo?.startsWith("/") && !input.returnTo.startsWith("//")
      ? input.returnTo
      : null;
  const vendorPath = toVendorPath({ id: vendorId, slug: vendorRow?.slug });
  // The vendor page is a cached render (ISR); expire it so the form
  // lands on a page that already shows this entry (and so does everyone
  // else's next visit). Also clears a cached "not found" for a vendor this
  // save just created.
  await revalidateVendorPage({ id: vendorId, slug: vendorRow?.slug });
  const target = !returnTo
    ? vendorPath
    : returnTo === vendorPath || returnTo.startsWith(`${vendorPath}?`)
      ? returnTo
      : `${vendorPath}?from=${encodeURIComponent(returnTo)}`;

  return { ok: true, href: target };
}
