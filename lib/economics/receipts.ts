import "server-only";

import { createServiceRoleClient } from "@/lib/supabase/server";
import { COST_CATEGORIES, type Receipt } from "./model";

/**
 * Billing receipts from Gmail, by way of a script in the owner's own Google
 * account (scripts/receipts-apps-script). This side never holds a Gmail key:
 * it sends a password and gets back service, amount, date and receipt number.
 */

const FIRST_DAY = "2026-06-01";
/** Fetch again from this long before the newest receipt, for late arrivals. */
const OVERLAP_MS = 35 * 24 * 60 * 60 * 1000;

export type ReceiptState =
  | { state: "off" }
  | { state: "error" }
  | {
      state: "on";
      receipts: Receipt[];
      /** The last fetch, whether or not it worked. Null: never fetched. */
      check: { at: number; ok: boolean } | null;
    };

function config(): { url: string; secret: string } | null {
  const url = process.env.RECEIPTS_SCRIPT_URL;
  const secret = process.env.RECEIPTS_SCRIPT_SECRET;
  return url && secret ? { url, secret } : null;
}

/** What is stored already. Does not contact Google. */
export async function loadReceipts(): Promise<ReceiptState> {
  if (!config()) return { state: "off" };
  const svc = createServiceRoleClient();
  const [receipts, checks] = await Promise.all([
    svc
      .from("cost_receipts")
      .select("id, category, amount_cents, charged_on, reference, status")
      .order("charged_on", { ascending: false }),
    svc
      .from("receipt_checks")
      .select("checked_at, ok")
      .order("checked_at", { ascending: false })
      .limit(1),
  ]);
  if (receipts.error || checks.error) {
    console.error(
      "[economics] receipts read failed",
      receipts.error ?? checks.error,
    );
    return { state: "error" };
  }
  const last = checks.data[0];
  return {
    state: "on",
    receipts: receipts.data as Receipt[],
    check: last ? { at: Date.parse(last.checked_at), ok: last.ok } : null,
  };
}

/** The script's answer is outside input: keep only rows that look right. */
function parseReceipt(raw: unknown): Omit<Receipt, "status"> | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r.id !== "string" || !/^[\w-]{1,64}$/.test(r.id))
    return null;
  if (!COST_CATEGORIES.some((c) => c.id === r.category)) return null;
  if (
    typeof r.charged_on !== "string" ||
    !/^20\d\d-(0[1-9]|1[0-2])-\d\d$/.test(r.charged_on)
  )
    return null;
  const cents = r.amount_cents;
  const readable =
    typeof cents === "number" &&
    Number.isInteger(cents) &&
    cents >= 0 &&
    cents <= 100_000_000;
  return {
    id: r.id,
    category: r.category as string,
    amount_cents: readable ? cents : null,
    charged_on: r.charged_on,
    reference:
      typeof r.reference === "string" ? r.reference.slice(0, 60) : null,
  };
}

async function fetchReceipts(c: { url: string; secret: string }) {
  if (!c.url.startsWith("https://script.google.com/"))
    throw new Error("RECEIPTS_SCRIPT_URL is not a script.google.com address");
  const svc = createServiceRoleClient();
  const newest = await svc
    .from("cost_receipts")
    .select("charged_on")
    .order("charged_on", { ascending: false })
    .limit(1);
  if (newest.error) throw newest.error;
  const last = newest.data[0]?.charged_on;
  const since = last
    ? new Date(Date.parse(last) - OVERLAP_MS).toISOString().slice(0, 10)
    : FIRST_DAY;

  const res = await fetch(c.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: c.secret, since }),
    cache: "no-store",
    signal: AbortSignal.timeout(40_000),
  });
  // A wrong deployment setting answers with a sign-in page, so this throws.
  const body = (await res.json()) as { receipts?: unknown; error?: string };
  if (!Array.isArray(body.receipts))
    throw new Error(`receipt script answered: ${body.error ?? res.status}`);

  const rows = body.receipts.map(parseReceipt).filter((r) => r !== null);
  if (rows.length !== body.receipts.length)
    console.error("[economics] receipts dropped as malformed", {
      kept: rows.length,
      sent: body.receipts.length,
    });
  if (rows.length) {
    const { error } = await svc
      .from("cost_receipts")
      .upsert(rows, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw error;
  }
}

/**
 * Asks the script for new receipts and stores them as pending. Records the
 * attempt either way, so a broken script is not retried on every open. Throws
 * only when the attempt cannot be recorded.
 */
export async function checkReceipts(): Promise<void> {
  const c = config();
  if (!c) return;
  let ok = true;
  try {
    await fetchReceipts(c);
  } catch (e) {
    console.error("[economics] receipt check failed", e);
    ok = false;
  }
  const { error } = await createServiceRoleClient()
    .from("receipt_checks")
    .insert({ ok });
  if (error) throw error;
}
