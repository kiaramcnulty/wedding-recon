"use server";

import { revalidatePath } from "next/cache";

import { isAdminUser } from "@/lib/auth/admin";
import {
  CADENCES,
  COST_CATEGORIES,
  isMonth,
  parseAmount,
} from "@/lib/economics/model";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";

export type CostResult = { ok: true } | { ok: false; error: string };

const PATH = "/portal/admin/economics";
const UUID = /^[0-9a-f-]{36}$/i;

/** business_costs is deny-all RLS, so this check is the only gate on it. */
async function callerIsAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return isAdminUser(supabase, user?.id);
}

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
  revalidatePath(PATH);
  return { ok: true };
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
  revalidatePath(PATH);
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
  revalidatePath(PATH);
  return { ok: true };
}
