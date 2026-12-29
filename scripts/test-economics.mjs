#!/usr/bin/env node
/**
 * Checks on the unit economics maths (lib/economics/model.ts) and on migration
 * 0054, run in embedded Postgres. Receipts: scripts/test-receipts.mjs. Offline.
 *
 *   node scripts/test-economics.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

import {
  addMonths,
  buildEconomics,
  costInMonth,
  formatMoney,
  isMonth,
  monthOf,
  parseAmount,
} from "../lib/economics/model.ts";

let pass = 0;
const eq = (label, got, want) => {
  assert.deepEqual(got, want, label);
  pass++;
  console.log(`  ok   ${label}`);
};
const at = (iso) => Date.parse(iso) / 1000;
const cost = (o) => ({
  id: "x",
  category: "vercel",
  amount_cents: 1000,
  cadence: "once",
  start_month: "2026-09-01",
  end_month: null,
  note: null,
  ...o,
});

// Months
eq("a late-evening Pacific charge stays in its month", monthOf(new Date("2026-10-01T05:00:00Z")), "2026-09");
eq("addMonths crosses a year", addMonths("2026-12", 1), "2027-01");
eq("addMonths goes back across a year", addMonths("2027-01", -2), "2026-11");

// Cadence
eq("once applies in its month", costInMonth(cost(), "2026-09"), 1000);
eq("once does not repeat", costInMonth(cost(), "2026-10"), null);
const monthly = cost({ cadence: "monthly", end_month: "2026-11-01" });
eq("monthly not before start", costInMonth(monthly, "2026-08"), null);
eq("monthly through its last month", costInMonth(monthly, "2026-11"), 1000);
eq("monthly not after its last month", costInMonth(monthly, "2026-12"), null);
const yearly = cost({ cadence: "yearly" });
eq("yearly only in its month", costInMonth(yearly, "2027-08"), null);
eq("yearly renews", costInMonth(yearly, "2027-09"), 1000);

// The whole build
const e = buildEconomics({
  now: new Date("2026-12-25T12:00:00Z"),
  txns: [
    { created: at("2026-09-19T18:00:00Z"), amount: 12000, fee: 378, reporting_category: "charge", charge: "a" },
    { created: at("2026-10-05T18:00:00Z"), amount: 12000, fee: 378, reporting_category: "charge", charge: "b" },
    { created: at("2026-10-06T18:00:00Z"), amount: -12000, fee: 0, reporting_category: "refund", charge: "b" },
    { created: at("2026-10-07T18:00:00Z"), amount: -11244, fee: 0, reporting_category: "payout" },
    { created: at("2026-12-02T18:00:00Z"), amount: -84, fee: 0, reporting_category: "fee" },
  ],
  subs: [
    { created: at("2026-09-19T18:00:00Z"), status: "active" },
    { created: at("2026-10-05T18:00:00Z"), status: "canceled" },
    { created: at("2026-10-06T18:00:00Z"), status: "incomplete_expired" },
  ],
  costs: [
    cost({ category: "google_apis", amount_cents: 7600, start_month: "2026-07-01" }),
    cost({ category: "google_ads", amount_cents: 5000, cadence: "monthly", start_month: "2026-10-01" }),
    cost({ category: "supabase", amount_cents: 0, cadence: "monthly", start_month: "2026-12-01" }),
    cost({ category: "domain", start_month: "2027-02-01" }),
  ],
});
const by = Object.fromEntries(e.months.map((m) => [m.month, m]));
eq("months run without gaps from first activity to now", Object.keys(by), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
eq("a $120 payment is $20 a month, before fees", [by["2026-09"].revenue, by["2026-11"].revenue], [2000, 2000]);
eq("Stripe fees are a cost", by["2026-09"].costs, 378);
eq("a refund cancels its charge, but not the fee; payouts are ignored", [by["2026-10"].revenue, by["2026-10"].stripeFees], [2000, 378]);
eq("a separately billed Stripe fee counts", by["2026-12"].stripeFees, 84);
eq("ad spend is tracked", by["2026-11"].adSpend, 5000);
eq("a zero entry is present, no entry is absent", [by["2026-12"].byCategory.supabase, "supabase" in by["2026-11"].byCategory], [0, false]);
eq("cash collected keeps the whole payment", [by["2026-09"].collected, by["2026-10"].collected], [12000, 0]);
eq("cumulative revenue is only what was earned", by["2026-12"].cumRevenue, 8000);
eq("cumulative costs", by["2026-12"].cumCosts, 7600 + 378 + 378 + 15000 + 84);
eq("cumulative net equals the sum of monthly nets", by["2026-12"].cumNet, e.months.reduce((n, m) => n + m.net, 0));
eq("vendors: active, ever paid", [e.activeVendors, e.totalNewVendors], [1, 2]);
eq("recurring revenue is active subscriptions at $20", e.recurring, 2000);
eq("booked is the paid months still to come, without the refunded one", [e.booked, e.bookedThrough], [4000, "2027-02"]);
eq("untouched categories are reported", [e.neverEntered.includes("Vercel"), e.neverEntered.includes("Supabase")], [true, false]);

// A refund two months in takes back what was counted and stops the rest
const r = buildEconomics({
  now: new Date("2027-04-25T12:00:00Z"),
  subs: [],
  costs: [],
  txns: [
    { created: at("2026-09-19T18:00:00Z"), amount: 12000, fee: 0, reporting_category: "charge", charge: "a" },
    { created: at("2026-11-02T18:00:00Z"), amount: -12000, fee: 0, reporting_category: "refund", charge: "a" },
  ],
});
eq("nothing is booked once the terms are over", [r.booked, r.bookedThrough], [0, null]);
eq("a later refund", r.months.map((m) => m.revenue), [2000, 2000, -4000, 0, 0, 0, 0, 0]);
const oct = (charges, refunds = []) =>
  buildEconomics({
    now: new Date("2026-12-25T12:00:00Z"), subs: [], costs: [],
    txns: [
      ...charges.map((charge) => ({ created: at("2026-10-10T18:00:00Z"), amount: 12000, fee: 0, reporting_category: "charge", charge })),
      ...refunds.map((charge) => ({ created: at("2026-11-10T18:00:00Z"), amount: -12000, fee: 0, reporting_category: "refund", charge })),
    ],
  }).months.map((m) => [m.revenue, m.collected]);
eq("a payment with no charge id is still spread", oct([null]), [[2000, 12000], [2000, 0], [2000, 0]]);
eq("four payments in October, one refunded in November", oct(["a", "b", "c", "d"], ["d"]), [[8000, 48000], [4000, -12000], [6000, 0]]);
const odd = buildEconomics({
  now: new Date("2027-02-25T12:00:00Z"),
  subs: [],
  costs: [],
  txns: [{ created: at("2026-09-19T18:00:00Z"), amount: 10001, fee: 0, reporting_category: "charge", charge: "a" }],
});
eq("an uneven split still adds up", odd.months.at(-1).cumRevenue, 10001);

const empty = buildEconomics({ now: new Date("2026-12-25T12:00:00Z"), txns: [], subs: [], costs: [] });
eq("no data still gives the current month", [empty.months.length, empty.months[0].net], [1, 0]);

// Input parsing
eq("amounts", ["25", "$1,234.56", "0", "19.99"].map(parseAmount), [2500, 123456, 0, 1999]);
eq("bad amounts", ["", "-5", "1,2", "1.234", "abc", "1e3"].map(parseAmount), Array(6).fill(null));
eq("months", ["2026-07", "2026-13", "2026-7", "2026-07-01"].map(isMonth), [true, false, false, false]);
eq("money", [formatMoney(-123456), formatMoney(0)], ["−$1,234.56", "$0.00"]);

// Migration 0054
const db = new PGlite();
const sql = readFileSync(new URL("../supabase/migrations/0054_business_costs.sql", import.meta.url), "utf8");
await db.exec("create role service_role");
await db.exec(sql);
await db.exec(sql);
const granted = await db.query("select has_table_privilege('service_role', 'business_costs', 'select, insert, update, delete') as ok");
eq("the service role can use it", granted.rows[0].ok, true);
eq("0054 is re-runnable", true, true);
eq("no apostrophes in SQL comments", sql.split("\n").some((l) => /--.*'/.test(l)), false);
const insert = (cadence, start, end, cents = 100) =>
  db
    .query("insert into business_costs (category, amount_cents, cadence, start_month, end_month) values ('vercel', $1, $2, $3, $4)", [cents, cadence, start, end])
    .then(() => "ok", (err) => err.code);
eq("a valid row inserts", await insert("monthly", "2026-09-01", "2026-09-01"), "ok");
eq("an ongoing row inserts", await insert("yearly", "2026-09-01", null), "ok");
eq("end before start is refused", await insert("monthly", "2026-09-01", "2026-08-01"), "23514");
eq("mid-month is refused", await insert("once", "2026-09-15", null), "23514");
eq("negative is refused", await insert("once", "2026-09-01", null, -1), "23514");
const rls = await db.query("select relrowsecurity from pg_class where relname = 'business_costs'");
eq("RLS is on", rls.rows[0].relrowsecurity, true);

console.log(`\n${pass} passed`);
