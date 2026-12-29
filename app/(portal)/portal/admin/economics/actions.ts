"use server";

import { isAdminUser } from "@/lib/auth/admin";
import {
  CADENCES,
  COST_CATEGORIES,
  isMonth,
  parseAmount,
} from "@/lib/economics/model";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";

export type CostResult = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f-]{36}$/i;

/** business_costs is deny-all RLS, so this check is the only gate on it. */
async function callerIsAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return isAdminUser(supabase, user?.id);
}

// These actions do not call revalidatePath: it would also drop the
// kept Stripe read. The form calls router.refresh() instead.

export async function addCost(input: {
  category: string;
  amount: string;
  cadence: string;
  month: string;
  note: string;
}): Promise<CostResult> {
  if (!(await callerIsAdmin())) return { ok: false, error: "Not authorized." };

  const cents = parseAmount(String(input.amount));
  if (cents === null)
    return { ok: false, error: "Enter an amount like 25 or 25.50." };
  if (!COST_CATEGORIES.some((c) => c.id === input.category))
    return { ok: false, error: "Pick a category." };
  if (!CADENCES.some((c) => c === input.cadence))
    return { ok: false, error: "Pick how often it repeats." };
  if (!isMonth(String(input.month)))
    return { ok: false, error: "Pick a month." };

  const { error } = await createServiceRoleClient()
    .from("business_costs")
    .insert({
      category: input.category,
      amount_cents: cents,
      cadence: input.cadence,
      start_month: `${input.month}-01`,
      note: String(input.note).trim().slice(0, 200) || null,
    });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Counts a receipt: marks it, then adds it to the ledger as a one-time cost.
 * `amount` is only used when the email's own amount could not be read. Marking
 * first, and only if still pending, stops a double click counting it twice.
 */
export async function countReceipt(
  id: string,
  amount: string,
): Promise<CostResult> {
  if (!(await callerIsAdmin())) return { ok: false, error: "Not authorized." };
  const svc = createServiceRoleClient();
  const { data: receipt, error: readError } = await svc
    .from("cost_receipts")
    .select("amount_cents")
    .eq("id", String(id))
    .maybeSingle();
  if (readError || !receipt)
    return { ok: false, error: readError?.message ?? "Unknown receipt." };
  const cents = receipt.amount_cents ?? parseAmount(String(amount));
  if (cents === null)
    return { ok: false, error: "Enter an amount like 25 or 25.50." };

  const { data: marked, error } = await svc
    .from("cost_receipts")
    .update({ status: "counted", amount_cents: cents })
    .eq("id", String(id))
    .eq("status", "pending")
    .select("category, charged_on, reference")
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!marked) return { ok: false, error: "Already handled." };

  const { error: insertError } = await svc.from("business_costs").insert({
    category: marked.category,
    amount_cents: cents,
    cadence: "once",
    start_month: `${marked.charged_on.slice(0, 7)}-01`,
    note: marked.reference ? `Receipt ${marked.reference}` : "From a receipt",
  });
  if (insertError) {
    await svc
      .from("cost_receipts")
      .update({ status: "pending", amount_cents: receipt.amount_cents })
      .eq("id", String(id));
    return { ok: false, error: insertError.message };
  }
  return { ok: true };
}

/**
 * Counts many receipts at once. Marks the ones still pending with a readable
 * amount, then adds exactly those to the ledger in one insert.
 */
export async function countReceipts(ids: string[]): Promise<CostResult> {
  if (!(await callerIsAdmin())) return { ok: false, error: "Not authorized." };
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200)
    return { ok: false, error: "Pick between 1 and 200 receipts." };
  const svc = createServiceRoleClient();
  const { data: marked, error } = await svc
    .from("cost_receipts")
    .update({ status: "counted" })
    .in("id", ids.map(String))
    .eq("status", "pending")
    .not("amount_cents", "is", null)
    .select("id, category, amount_cents, charged_on, reference");
  if (error) return { ok: false, error: error.message };
  if (marked.length === 0) return { ok: false, error: "Already handled." };

  const { error: insertError } = await svc.from("business_costs").insert(
    marked.map((r) => ({
      category: r.category,
      amount_cents: r.amount_cents,
      cadence: "once",
      start_month: `${r.charged_on.slice(0, 7)}-01`,
      note: r.reference ? `Receipt ${r.reference}` : "From a receipt",
    })),
  );
  if (insertError) {
    await svc
      .from("cost_receipts")
      .update({ status: "pending" })
      .in(
        "id",
        marked.map((r) => r.id),
      );
    return { ok: false, error: insertError.message };
  }
  return { ok: true };
}

/** Leaves a receipt out of the ledger for good. */
export async function skipReceipt(id: string): Promise<CostResult> {
  if (!(await callerIsAdmin())) return { ok: false, error: "Not authorized." };
  const { error } = await createServiceRoleClient()
    .from("cost_receipts")
    .update({ status: "skipped" })
    .eq("id", String(id))
    .eq("status", "pending");
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** End a repeating cost; `lastMonth` is the last month it was charged. */
export async function endCost(
  id: string,
  lastMonth: string,
): Promise<CostResult> {
  if (!(await callerIsAdmin())) return { ok: false, error: "Not authorized." };
  if (!UUID.test(id) || !isMonth(lastMonth))
    return { ok: false, error: "Pick a month." };

  const { error } = await createServiceRoleClient()
    .from("business_costs")
    .update({ end_month: `${lastMonth}-01` })
    .eq("id", id);
  if (error)
    return {
      ok: false,
      // 23514: the check that end_month is not before start_month.
      error:
        error.code === "23514"
          ? "That is before the cost started. Delete it instead."
          : error.message,
    };
  return { ok: true };
}

export async function deleteCost(id: string): Promise<CostResult> {
  if (!(await callerIsAdmin())) return { ok: false, error: "Not authorized." };
  if (!UUID.test(id)) return { ok: false, error: "Unknown entry." };
  const { error } = await createServiceRoleClient()
    .from("business_costs")
    .delete()
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
