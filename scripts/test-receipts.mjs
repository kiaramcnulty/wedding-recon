#!/usr/bin/env node
/**
 * Runs the real receipt script (scripts/receipts-apps-script/Code.gs) against
 * made-up emails with stand-ins for the Google services, then checks which
 * receipts the dashboard asks about, and migration 0055. Offline.
 *
 *   node scripts/test-receipts.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";

import { receiptsToReview } from "../lib/economics/model.ts";

let pass = 0;
const eq = (label, got, want) => {
  // Through JSON: objects made inside the vm have another realm's prototypes.
  assert.deepEqual(JSON.parse(JSON.stringify(got)), want, label);
  pass++;
  console.log(`  ok   ${label}`);
};
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const inbox = [];
/** `html` true sends the subject as the plain part, as Supabase does. */
const mail = (id, from, subject, body, sent, html = false) =>
  inbox.push({
    id,
    internalDate: String(Date.parse(sent)),
    payload: {
      mimeType: "multipart/alternative",
      headers: [
        { name: "From", value: from },
        { name: "Subject", value: subject },
      ],
      parts: (html
        ? [["text/plain", subject], ["text/html", body]]
        : [["text/plain", body]]
      ).map(([mimeType, text]) => ({
        mimeType,
        // The advanced service returns signed bytes, not base64.
        body: { data: [...new Int8Array(Buffer.from(text))] },
      })),
    },
  });

const queries = [];
const sandbox = {
  console: { log() {}, error() {} },
  PropertiesService: {
    getScriptProperties: () => ({ getProperty: () => sandbox.secret }),
  },
  secret: "right",
  ContentService: {
    MimeType: { JSON: "json" },
    createTextOutput: (text) => ({ setMimeType: () => text }),
  },
  Utilities: {
    newBlob: (bytes) => ({
      getDataAsString: () => Buffer.from(Int8Array.from(bytes)).toString(),
    }),
    formatDate: (d, timeZone) => d.toLocaleDateString("en-CA", { timeZone }),
  },
  Gmail: {
    Users: {
      Messages: {
        // Two per page, so paging is exercised.
        list: (_, { q, pageToken = "0" }) => {
          queries.push(q);
          const i = Number(pageToken);
          return {
            messages: inbox.slice(i, i + 2).map(({ id }) => ({ id })),
            nextPageToken: i + 2 < inbox.length ? String(i + 2) : undefined,
          };
        },
        get: (_, id) => inbox.find((m) => m.id === id),
      },
    },
  },
};
vm.runInNewContext(read("./receipts-apps-script/Code.gs"), sandbox);
const call = (body) =>
  JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }));

const google = "Google Payments <payments-noreply@google.com>";
const supabase = '"Supabase Pte. Ltd." <invoice+statements@supabase.com>';
mail("cloud", google, "Google: We've received your payment for 1111-2222-3333",
  "Your payment amount of $1,040.80 to Google was received on Dec 1, 2026.\nPayment for:\nGoogle Cloud\nPayment ID: CLOUD abc123", "2026-12-02T03:00:00Z");
mail("workspace", google, "Google Workspace: Payment received",
  "Your payment of $8.40 was applied to Google Workspace on Dec 1, 2026.", "2026-12-02T03:00:00Z");
mail("supa", supabase, "Payment received for Supabase Pte. Ltd. invoice (#ABCD-00008)",
  "<style>p{width:$9.99}</style><p>Your invoice has been paid.</p><b>&#36;26.29</b> has been charged. Paid on Dec 14, 2026", "2026-12-14T20:00:00Z", true);
mail("supa-new", supabase, "New invoice from Supabase Pte. Ltd. (#ABCD-00008)", "Amount due $26.29", "2026-12-14T19:00:00Z");
mail("domain", "Cloudflare <noreply@notify.cloudflare.com>", "Purchase confirmed",
  "We confirmed your purchase of $10.46 with amex card.", "2026-06-10T05:00:00Z");
mail("meta", "Meta for Business <noreply@business-updates.facebook.com>", "Your Meta ads receipt (Account ID: 1234567890)",
  "<div>Receipt for</div><div>Wedding Recon (1234567890)</div><td>Amount billed</td><td><div>$2.02 USD</div></td><td>Date range</td><td>Dec 28, 2026, 12:00 AM - Dec 28, 2026, 1:15 PM</td><td>Reference number</td><td>ABC123</td><td>Total</td><td>$2.02</td>You&#39;ll be billed when ad costs reach $2.00", "2026-12-28T21:17:00Z", true);
mail("meta-other", "Meta <noreply@business-updates.facebook.com>", "Your ad was approved", "Budget $5.00", "2026-12-28T21:17:00Z");
mail("unread", "Vercel <billing@vercel.com>", "Your receipt from Vercel", "See the attached PDF.", "2026-12-05T20:00:00Z");
mail("personal", google, "Google: We've received your payment for 9", "Your payment of $2.99 was received. Payment for: Google One", "2026-12-05T20:00:00Z");
mail("fake", '"billing@vercel.com" <billing@vercel.com.evil.test>', "Your receipt from Vercel", "Amount paid $500.00", "2026-12-05T20:00:00Z");
mail("friend", "Sam <sam@example.com>", "Dinner receipt", "You owe me $20.00", "2026-12-05T20:00:00Z");

eq("a wrong password gets nothing", call({ secret: "wrong" }), { error: "denied" });
eq("no password gets nothing", call({}), { error: "denied" });
sandbox.secret = null;
eq("before setup, nothing gets in", call({ secret: null }), { error: "denied" });
sandbox.secret = "right";
eq("the inbox was not searched for any of those", queries.length, 0);

const { receipts } = call({ secret: "right", since: "2026-06-01" });
const got = Object.fromEntries(receipts.map((r) => [r.id, r]));
const want = (id, category, amount_cents, charged_on, reference = null) =>
  eq(id, got[id], { id, category, amount_cents, charged_on, reference });
want("cloud", "google_apis", 104080, "2026-12-01", "CLOUD abc123");
want("workspace", "email", 840, "2026-12-01");
want("supa", "supabase", 2629, "2026-12-14", "ABCD-00008");
want("domain", "domain", 1046, "2026-06-09");
want("meta", "meta_ads", 202, "2026-12-28");
want("unread", "vercel", null, "2026-12-05");
eq("nothing else comes back", Object.keys(got).sort(), ["cloud", "domain", "meta", "supa", "unread", "workspace"]);
eq("the search starts at the date asked for", queries[0].endsWith("after:2026/06/01"), true);
call({ secret: "right", since: "2026/01/01 OR from:sam" });
eq("a date cannot smuggle in a search", queries.at(-1).endsWith("after:2026/06/01"), true);

// Read-only, and nothing beyond Gmail
eq("the only permission is reading mail", JSON.parse(read("./receipts-apps-script/appsscript.json")).oauthScopes, [
  "https://www.googleapis.com/auth/gmail.readonly",
]);

// What the dashboard asks about
const receipt = (id, o) => ({
  id, category: "supabase", amount_cents: 2629, charged_on: "2026-12-14", reference: null, status: "pending", ...o,
});
const cost = (o) => ({
  id: "x", category: "supabase", amount_cents: 2629, cadence: "monthly", start_month: "2026-08-01", end_month: null, note: null, ...o,
});
const review = (receipts, costs) => receiptsToReview(receipts, costs).map((r) => [r.id, r.alreadyEntered]);
eq("a new receipt is shown", review([receipt("a")], []), [["a", null]]);
eq("one the ledger covers is not", review([receipt("a")], [cost()]), []);
eq("a second charge that month is", review([receipt("a"), receipt("b")], [cost()]), [["b", 2629]]);
eq("a changed price is, with a warning", review([receipt("a", { amount_cents: 3000 })], [cost()]), [["a", 2629]]);
eq("a counted receipt does not hide a new one",
  review([receipt("new"), receipt("old", { status: "counted" })], [cost({ cadence: "once", start_month: "2026-12-01" })]), [["new", 2629]]);
eq("a skipped one stays away", review([receipt("a", { status: "skipped" })], []), []);
const look = (receipts, costs) => receiptsToReview(receipts, costs).map((r) => r.needsLook);
const ad = { category: "meta_ads", amount_cents: 202 };
eq("count all takes ads on top of ads already counted",
  look([receipt("a", ad), receipt("b", { ...ad, amount_cents: 205 })], [cost({ ...ad, amount_cents: 407, cadence: "once", start_month: "2026-12-01" })]), [false, false]);
eq("count all leaves a possible repeat of a monthly bill", look([receipt("a", { amount_cents: 3000 })], [cost()]), [true]);
eq("a $0 free tier does not hold a receipt back", look([receipt("a")], [cost({ amount_cents: 0 })]), [false]);
eq("count all leaves an unreadable amount", look([receipt("a", { amount_cents: null })], []), [true]);
eq("an unreadable amount is shown", review([receipt("a", { amount_cents: null })], [cost()]), [["a", 2629]]);

// Migration 0055
const db = new PGlite();
const sql = read("../supabase/migrations/0055_cost_receipts.sql");
await db.exec("create role service_role");
await db.exec(sql);
await db.exec(sql);
eq("no apostrophes in SQL comments", sql.split("\n").some((l) => /--.*'/.test(l)), false);
for (const table of ["cost_receipts", "receipt_checks"]) {
  const { rows } = await db.query(
    "select relrowsecurity as rls, has_table_privilege('service_role', oid, 'select, insert, update, delete') as granted from pg_class where relname = $1",
    [table],
  );
  eq(`${table}: RLS on, service role granted`, rows[0], { rls: true, granted: true });
}

console.log(`\n${pass} passed`);
