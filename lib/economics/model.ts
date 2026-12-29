/**
 * The arithmetic of the unit economics dashboard (/portal/admin/economics).
 *
 * Pure on purpose: no Stripe client, no database, so
 * `scripts/test-economics.mjs` can check every rule offline.
 *
 * REVENUE IS SPREAD, COSTS ARE NOT. A $120 payment buys six months, so it is
 * $20 of revenue in each of six months, starting with the month it was charged
 * (`collected` keeps the cash figure). A cost counts in the month it was
 * charged: a yearly domain is one charge in its renewal month.
 *
 * All money is integer cents. Months are "YYYY-MM" strings, which sort and
 * compare correctly as text.
 */

/** Months turn over at midnight here, for both Stripe charges and "now". */
export const BUSINESS_TIME_ZONE = "America/Los_Angeles";

/** What one payment covers: the only plan is $120 every 6 months. */
export const TERM_MONTHS = 6;
/** What an active subscription is worth a month: $120 over six months. */
export const MONTHLY_PRICE_CENTS = 2000;

/** Costs entered by hand. Stripe fees are not here: they come from Stripe. */
export const COST_CATEGORIES = [
  { id: "google_ads", label: "Google Ads", ads: true },
  { id: "meta_ads", label: "Meta Ads", ads: true },
  { id: "google_apis", label: "Google APIs", ads: false },
  { id: "supabase", label: "Supabase", ads: false },
  { id: "vercel", label: "Vercel", ads: false },
  { id: "email", label: "Email (Resend, Workspace)", ads: false },
  { id: "domain", label: "Domain", ads: false },
  { id: "ai", label: "AI (Claude, Anthropic API)", ads: false },
  { id: "posthog", label: "PostHog", ads: false },
  { id: "outreach", label: "Vendor outreach tools", ads: false },
  { id: "other", label: "Other", ads: false },
] as const;

export type CostCategory = (typeof COST_CATEGORIES)[number]["id"];
export const CADENCES = ["once", "monthly", "yearly"] as const;
export type Cadence = (typeof CADENCES)[number];

export interface CostRow {
  id: string;
  category: string;
  amount_cents: number;
  cadence: Cadence;
  /** First of the month, "YYYY-MM-01". */
  start_month: string;
  end_month: string | null;
  note: string | null;
}

/** A billing email found by the receipt script (0055). */
export interface Receipt {
  id: string;
  category: string;
  /** Null when the amount could not be read from the email. */
  amount_cents: number | null;
  /** "YYYY-MM-DD" */
  charged_on: string;
  reference: string | null;
  status: "pending" | "counted" | "skipped";
}

export interface ReceiptToReview extends Receipt {
  /** What the ledger already has for this category and month, if anything. */
  alreadyEntered: number | null;
  /**
   * Left out of "Count all": the amount could not be read, or a repeating cost
   * already covers the month, so this may be the same bill at a new price.
   */
  needsLook: boolean;
}

/**
 * The receipts an admin still has to decide on. A receipt the ledger already
 * covers (same category, month and amount) is left out, so a bill set to repeat
 * does not ask again every month. One entry covers one receipt: a second
 * identical charge in the month is still shown.
 */
export function receiptsToReview(
  receipts: Receipt[],
  costs: CostRow[],
): ReceiptToReview[] {
  const free = new Map<string, number>();
  const key = (r: Receipt) =>
    `${r.category} ${r.charged_on.slice(0, 7)} ${r.amount_cents}`;
  const covers = (r: Receipt) => {
    const k = key(r);
    if (!free.has(k))
      free.set(
        k,
        costs.filter(
          (c) =>
            c.category === r.category &&
            costInMonth(c, r.charged_on.slice(0, 7)) === r.amount_cents,
        ).length,
      );
    const left = free.get(k)!;
    if (left > 0) free.set(k, left - 1);
    return left > 0;
  };
  // Counted receipts claim the entries they made before pending ones look.
  for (const r of receipts)
    if (r.status === "counted" && r.amount_cents !== null) covers(r);
  return receipts
    .filter((r) => r.status === "pending")
    .filter((r) => r.amount_cents === null || !covers(r))
    .map((r) => ({
      ...r,
      alreadyEntered:
        costs
          .filter((c) => c.category === r.category)
          .reduce(
            (n, c) => n + (costInMonth(c, r.charged_on.slice(0, 7)) ?? 0),
            0,
          ) || null,
      needsLook:
        r.amount_cents === null ||
        costs.some(
          (c) =>
            c.category === r.category &&
            c.cadence !== "once" &&
            (costInMonth(c, r.charged_on.slice(0, 7)) ?? 0) > 0,
        ),
    }));
}

/** The part of a Stripe balance transaction the maths needs. */
export interface StripeTxn {
  created: number;
  amount: number;
  fee: number;
  reporting_category: string;
  /** The charge this is, or that it refunds or disputes. */
  charge: string | null;
}

export interface StripeSub {
  created: number;
  status: string;
}

export interface MonthRow {
  month: string;
  /** This month's share of payments, after refunds, before Stripe fees. */
  revenue: number;
  /** Cash: what was charged, less refunds, in the month it moved. */
  collected: number;
  stripeFees: number;
  /** Only categories with an entry covering this month: absent is not zero. */
  byCategory: Record<string, number>;
  costs: number;
  adSpend: number;
  net: number;
  newVendors: number;
  cumRevenue: number;
  cumCosts: number;
  cumNet: number;
}

export interface Economics {
  /** Oldest first, no gaps, ending with the current month. */
  months: MonthRow[];
  activeVendors: number;
  /** Active subscriptions at the monthly price. */
  recurring: number;
  /** Already paid, for months after the current one. Renewals are not in it. */
  booked: number;
  /** The last month `booked` reaches, or null when nothing is booked. */
  bookedThrough: string | null;
  totalNewVendors: number;
  totalAdSpend: number;
  /** Categories with no entry at all, so the totals may be missing them. */
  neverEntered: string[];
}

const monthFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
});

export function monthOf(date: Date): string {
  const parts = monthFormat.formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}`;
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** What a ledger row costs in a month, or null if it does not apply then. */
export function costInMonth(row: CostRow, month: string): number | null {
  const start = row.start_month.slice(0, 7);
  const end = row.end_month?.slice(0, 7);
  if (month < start || (end && month > end)) return null;
  if (row.cadence === "once" && month !== start) return null;
  if (row.cadence === "yearly" && month.slice(5) !== start.slice(5)) return null;
  return row.amount_cents;
}

/** Stripe reporting categories that change what customers paid us. */
const REVENUE_CATEGORIES = new Set([
  "charge",
  "refund",
  "refund_failure",
  "partial_capture_reversal",
  "dispute",
  "dispute_reversal",
]);
/** Charges Stripe bills to the balance on their own, as negative amounts. */
const FEE_CATEGORIES = new Set(["fee", "network_cost", "tax"]);

/** Part `i` of `cents` split over a term, so the parts add up exactly. */
function share(cents: number, i: number): number {
  const upTo = (n: number) => Math.round((cents * n) / TERM_MONTHS);
  return upTo(i + 1) - upTo(i);
}

/** Checkouts that were started but never paid. */
const UNPAID_STATUSES = new Set(["incomplete", "incomplete_expired"]);

export function buildEconomics(input: {
  txns: StripeTxn[];
  subs: StripeSub[];
  costs: CostRow[];
  now: Date;
}): Economics {
  const current = monthOf(input.now);
  const revenue = new Map<string, number>();
  const collected = new Map<string, number>();
  const fees = new Map<string, number>();
  const signups = new Map<string, number>();
  const add = (map: Map<string, number>, month: string, n: number) =>
    map.set(month, (map.get(month) ?? 0) + n);

  const chargedIn = new Map<string, string>();
  for (const t of input.txns)
    if (t.reporting_category === "charge" && t.charge)
      chargedIn.set(t.charge, monthOf(new Date(t.created * 1000)));

  let first = current;
  for (const t of input.txns) {
    const month = monthOf(new Date(t.created * 1000));
    const isRevenue = REVENUE_CATEGORIES.has(t.reporting_category);
    // Payouts and top-ups only move our own money.
    const fee =
      t.fee + (FEE_CATEGORIES.has(t.reporting_category) ? -t.amount : 0);
    if (isRevenue) {
      add(collected, month, t.amount);
      // A refund undoes its own charge: the months still to come lose their
      // share, and the shares already counted come off the refund month.
      // A payment is always spread, even if Stripe did not say which charge.
      const start =
        t.reporting_category === "charge"
          ? month
          : t.charge
            ? chargedIn.get(t.charge)
            : undefined;
      if (start) {
        for (let i = 0; i < TERM_MONTHS; i++) {
          const m = addMonths(start, i);
          add(revenue, m < month ? month : m, share(t.amount, i));
        }
      } else {
        add(revenue, month, t.amount);
      }
    }
    if (fee) add(fees, month, fee);
    if ((isRevenue || fee) && month < first) first = month;
  }
  const paidSubs = input.subs.filter((s) => !UNPAID_STATUSES.has(s.status));
  for (const s of paidSubs) {
    const month = monthOf(new Date(s.created * 1000));
    add(signups, month, 1);
    if (month < first) first = month;
  }
  for (const c of input.costs) {
    const start = c.start_month.slice(0, 7);
    if (start < first) first = start;
  }

  const adIds = new Set<string>(
    COST_CATEGORIES.filter((c) => c.ads).map((c) => c.id),
  );
  const months: MonthRow[] = [];
  let cumRevenue = 0;
  let cumCosts = 0;
  for (let month = first; month <= current; month = addMonths(month, 1)) {
    const byCategory: Record<string, number> = {};
    for (const c of input.costs) {
      const cents = costInMonth(c, month);
      if (cents !== null)
        byCategory[c.category] = (byCategory[c.category] ?? 0) + cents;
    }
    const stripeFees = fees.get(month) ?? 0;
    const rev = revenue.get(month) ?? 0;
    let costs = stripeFees;
    let adSpend = 0;
    for (const [id, cents] of Object.entries(byCategory)) {
      costs += cents;
      if (adIds.has(id)) adSpend += cents;
    }
    cumRevenue += rev;
    cumCosts += costs;
    months.push({
      month,
      revenue: rev,
      collected: collected.get(month) ?? 0,
      stripeFees,
      byCategory,
      costs,
      adSpend,
      net: rev - costs,
      newVendors: signups.get(month) ?? 0,
      cumRevenue,
      cumCosts,
      cumNet: cumRevenue - cumCosts,
    });
  }

  const ahead = [...revenue].filter(([m, cents]) => m > current && cents > 0);
  const activeVendors = input.subs.filter((s) => s.status === "active").length;

  const entered = new Set(input.costs.map((c) => c.category));
  return {
    months,
    activeVendors,
    recurring: activeVendors * MONTHLY_PRICE_CENTS,
    booked: ahead.reduce((n, [, cents]) => n + cents, 0),
    bookedThrough: ahead.map(([m]) => m).sort().at(-1) ?? null,
    totalNewVendors: paidSubs.length,
    totalAdSpend: months.reduce((n, m) => n + m.adSpend, 0),
    neverEntered: COST_CATEGORIES.filter(
      (c) => c.id !== "other" && !entered.has(c.id),
    ).map((c) => c.label),
  };
}

/** "$1,234.56" -> 123456. Null for anything that is not a plain amount. */
export function parseAmount(text: string): number | null {
  const clean = text.trim().replace(/^\$\s*/, "");
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean.replaceAll(",", "")) * 100);
  return cents <= 100_000_000 ? cents : null;
}

export function isMonth(text: string): boolean {
  return /^20\d\d-(0[1-9]|1[0-2])$/.test(text);
}

export function formatMoney(cents: number): string {
  const s = (Math.abs(cents) / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${cents < 0 ? "−" : ""}$${s}`;
}

export function formatMonth(month: string, style: "short" | "long" = "short") {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: style,
    year: "numeric",
  });
}
