import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";

import { CostLedger } from "@/components/portal/economics/cost-ledger";
import { EconomicsCharts } from "@/components/portal/economics/charts";
import { ReceiptReview } from "@/components/portal/economics/receipt-review";
import { RefreshBar } from "@/components/portal/economics/refresh-bar";
import { isAdminUser } from "@/lib/auth/admin";
import {
  BUSINESS_TIME_ZONE,
  addMonths,
  buildEconomics,
  COST_CATEGORIES,
  formatMoney,
  formatMonth,
  monthOf,
  type CostRow,
  MONTHLY_PRICE_CENTS,
  receiptsToReview,
  type Economics,
  type MonthRow,
} from "@/lib/economics/model";
import { loadReceipts } from "@/lib/economics/receipts";
import { loadCachedStripeData, MAX_AGE_MS } from "@/lib/economics/stripe";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";

/**
 * Unit economics, admin-only: revenue and fees from Stripe (kept for up to 7
 * days), every other cost from the business_costs ledger (0054). Same gate as the claims page:
 * a non-admin gets a 404. See docs/notes/admin-and-portal.md.
 */

export const metadata = { title: "Unit economics" };

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="status"
      className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
    >
      {children}
    </p>
  );
}

function Tile({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border p-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      <div className="mt-1 text-xs text-muted-foreground">{sub}</div>
    </div>
  );
}

/** Ad spend divided by vendors gained; a dash when there is nothing to divide. */
function perVendor(spend: number, vendors: number): string {
  return spend > 0 && vendors > 0
    ? formatMoney(Math.round(spend / vendors))
    : "—";
}

export default async function EconomicsPage() {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims.sub ?? null;
  if (!userId)
    redirect("/login?from=/portal/admin/economics&back=/for-vendors");
  if (!(await isAdminUser(supabase, userId))) notFound();

  const [stripe, ledger, receipts] = await Promise.all([
    loadCachedStripeData().catch((e: unknown) => {
      console.error("[economics] Stripe read failed", e);
      return null;
    }),
    createServiceRoleClient()
      .from("business_costs")
      .select(
        "id, category, amount_cents, cadence, start_month, end_month, note",
      )
      .order("start_month", { ascending: false })
      .order("created_at", { ascending: false }),
    loadReceipts(),
  ]);
  if (ledger.error)
    console.error("[economics] ledger read failed", ledger.error);

  const now = new Date();
  const costs = (ledger.data ?? []) as CostRow[];
  // Totals need both halves. With one missing they would be wrong but look
  // fine, so say what failed instead.
  const econ =
    stripe && !ledger.error
      ? buildEconomics({ txns: stripe.txns, subs: stripe.subs, costs, now })
      : null;

  const old = (time: number) => now.getTime() - time > MAX_AGE_MS;
  const when = (time: number) =>
    new Date(time).toLocaleString("en-US", {
      timeZone: BUSINESS_TIME_ZONE,
      dateStyle: "medium",
      timeStyle: "short",
    });

  return (
    <div className="flex flex-col gap-6 py-2">
      <Link
        href="/portal"
        className="flex w-fit items-center gap-1 text-sm text-muted-foreground no-underline hover:text-foreground"
      >
        <ChevronLeft className="size-4" />
        Back to portal
      </Link>

      <div>
        <h1 className="font-heading text-xl font-semibold">Unit economics</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Each $120 payment counts as $20 a month for six months, after
          refunds. Costs count in the month they were charged.
        </p>
        <div className="mt-3">
          <RefreshBar
            stripeAt={stripe && when(stripe.fetchedAt)}
            receiptsAt={
              receipts.state === "on" && receipts.check
                ? when(receipts.check.at)
                : null
            }
            withReceipts={receipts.state === "on"}
            stale={
              (!!stripe && old(stripe.fetchedAt)) ||
              (receipts.state === "on" &&
                (!receipts.check || old(receipts.check.at)))
            }
          />
        </div>
      </div>

      {!stripe && (
        <Notice>
          Stripe could not be read, so totals are hidden. Check
          STRIPE_SECRET_KEY, then refresh.
        </Notice>
      )}
      {stripe?.testMode && (
        <Notice>
          This deployment uses a Stripe test key, so the revenue here is not
          real. Open this page on the live site for real numbers.
        </Notice>
      )}
      {!!stripe?.skippedNonUsd && (
        <Notice>
          {stripe.skippedNonUsd} Stripe transactions not in US dollars are left
          out.
        </Notice>
      )}
      {ledger.error && (
        <Notice>
          The cost ledger could not be read, so totals are hidden. If migration
          0054_business_costs.sql has not been run in Supabase yet, run it, then
          reload.
        </Notice>
      )}
      {receipts.state === "on" && receipts.check?.ok === false && (
        <Notice>
          The last check for email receipts failed, so some may be missing.
          Press Refresh to try again.
        </Notice>
      )}
      {receipts.state === "error" && (
        <Notice>
          Email receipts could not be read. If migration 0055_cost_receipts.sql
          has not been run in Supabase yet, run it, then reload.
        </Notice>
      )}
      {econ && econ.neverEntered.length > 0 && (
        <Notice>
          Costs may be incomplete. Nothing entered yet for{" "}
          {econ.neverEntered.join(", ")}. If one is on a free tier, add it as $0
          monthly.
        </Notice>
      )}

      {receipts.state === "on" && !ledger.error && (
        <ReceiptReview receipts={receiptsToReview(receipts.receipts, costs)} />
      )}

      {econ && <Summary econ={econ} />}
      {!ledger.error && (
        <CostLedger costs={costs} currentMonth={monthOf(now)} />
      )}
    </div>
  );
}

function Summary({ econ }: { econ: Economics }) {
  const current = econ.months[econ.months.length - 1];
  const last = econ.months[econ.months.length - 2];
  const versus = (pick: (m: MonthRow) => number) =>
    last
      ? `${formatMonth(last.month)}: ${formatMoney(pick(last))}`
      : "First month";

  return (
    <>
      <section aria-labelledby="this-month" className="flex flex-col gap-3">
        <h2 id="this-month" className="font-heading font-semibold">
          {formatMonth(current.month, "long")} so far
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Tile
            label="Revenue"
            value={formatMoney(current.revenue)}
            sub={versus((m) => m.revenue)}
          />
          <Tile
            label="Costs"
            value={formatMoney(current.costs)}
            sub={versus((m) => m.costs)}
          />
          <Tile
            label="Net"
            value={formatMoney(current.net)}
            sub={versus((m) => m.net)}
          />
        </div>
      </section>

      <section aria-labelledby="subscriptions" className="flex flex-col gap-3">
        <h2 id="subscriptions" className="font-heading font-semibold">
          Subscriptions
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Tile
            label="Monthly recurring revenue"
            value={formatMoney(econ.recurring)}
            sub={`${econ.activeVendors} active × ${formatMoney(MONTHLY_PRICE_CENTS)} a month`}
          />
          <Tile
            label="Future booked revenue"
            value={formatMoney(econ.booked)}
            sub={
              econ.bookedThrough
                ? `Already paid, for ${formatMonth(addMonths(current.month, 1))} to ${formatMonth(econ.bookedThrough)}. No renewals.`
                : "No paid months left after this one"
            }
          />
        </div>
      </section>

      <section aria-labelledby="vendors" className="flex flex-col gap-3">
        <h2 id="vendors" className="font-heading font-semibold">
          Per paying vendor
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Tile
            label="Active subscriptions"
            value={String(econ.activeVendors)}
            sub={`${current.newVendors} new this month, ${econ.totalNewVendors} ever`}
          />
          <Tile
            label="Revenue per vendor"
            value={
              econ.totalNewVendors
                ? formatMoney(
                    Math.round(current.cumRevenue / econ.totalNewVendors),
                  )
                : "—"
            }
            sub="Earned so far ÷ all subscriptions"
          />
          <Tile
            label="Ad spend per new vendor"
            value={perVendor(econ.totalAdSpend, econ.totalNewVendors)}
            sub={`All time. This month: ${perVendor(current.adSpend, current.newVendors)}`}
          />
        </div>
      </section>

      <EconomicsCharts months={econ.months} />
      <Statement months={econ.months} />
    </>
  );
}

/** Every number behind the charts: one column per month, newest first. */
function Statement({ months }: { months: MonthRow[] }) {
  const columns = [...months].reverse();
  const current = columns[0];
  const used = COST_CATEGORIES.filter((c) =>
    months.some((m) => c.id in m.byCategory),
  );
  const sum = (pick: (m: MonthRow) => number) =>
    months.reduce((n, m) => n + pick(m), 0);

  type Row = {
    label: string;
    total: number;
    cell: (m: MonthRow) => number | undefined;
    strong?: boolean;
    rule?: boolean;
  };
  const rows: Row[] = [
    {
      label: "Revenue",
      total: current.cumRevenue,
      cell: (m) => m.revenue,
      strong: true,
    },
    {
      label: "Cash collected",
      total: sum((m) => m.collected),
      cell: (m) => m.collected,
    },
    ...used.map((c, i) => ({
      label: c.label,
      total: sum((m) => m.byCategory[c.id] ?? 0),
      cell: (m: MonthRow) => m.byCategory[c.id],
      rule: i === 0,
    })),
    {
      label: "Stripe fees",
      total: sum((m) => m.stripeFees),
      cell: (m) => m.stripeFees,
      rule: used.length === 0,
    },
    {
      label: "Total costs",
      total: current.cumCosts,
      cell: (m) => m.costs,
      strong: true,
      rule: true,
    },
    {
      label: "Net",
      total: current.cumNet,
      cell: (m) => m.net,
      strong: true,
    },
    {
      label: "Cumulative revenue",
      total: current.cumRevenue,
      cell: (m) => m.cumRevenue,
      rule: true,
    },
    {
      label: "Cumulative costs",
      total: current.cumCosts,
      cell: (m) => m.cumCosts,
    },
    {
      label: "Cumulative net",
      total: current.cumNet,
      cell: (m) => m.cumNet,
      strong: true,
    },
  ];

  return (
    <section aria-labelledby="by-month" className="flex flex-col gap-3">
      <div>
        <h2 id="by-month" className="font-heading font-semibold">
          Month by month
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          A dash means nothing was entered for that month.
        </p>
      </div>
      <div
        className="overflow-x-auto rounded-xl border"
        role="region"
        aria-labelledby="by-month"
        tabIndex={0}
      >
        <table className="w-full border-collapse text-sm tabular-nums">
          <thead>
            <tr className="border-b">
              <th className="sticky left-0 bg-ivory p-2.5 text-left font-medium">
                <span className="sr-only">Line</span>
              </th>
              <th className="p-2.5 text-right font-medium">All time</th>
              {columns.map((m, i) => (
                <th
                  key={m.month}
                  className="p-2.5 text-right font-medium whitespace-nowrap"
                >
                  {formatMonth(m.month)}
                  {i === 0 && " (so far)"}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.label}
                className={`${r.rule ? "border-t" : ""} ${r.strong ? "font-semibold" : ""}`}
              >
                <th
                  scope="row"
                  className={`sticky left-0 max-w-40 bg-ivory p-2.5 text-left ${r.strong ? "font-semibold" : "font-normal"}`}
                >
                  {r.label}
                </th>
                <td className="p-2.5 text-right whitespace-nowrap">
                  {formatMoney(r.total)}
                </td>
                {columns.map((m) => {
                  const v = r.cell(m);
                  return (
                    <td
                      key={m.month}
                      className="p-2.5 text-right whitespace-nowrap"
                    >
                      {v === undefined ? "—" : formatMoney(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
