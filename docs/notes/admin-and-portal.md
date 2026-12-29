# Admin permissions and the vendor portal (paid tier)

The two surfaces that are not the couple-facing app: the site-admin flag, and the
Vendor Verification paid tier a vendor uses to claim and dress up their listing.

### Admin permissions (`is_admin`, migration `0041`)
- **One flag, deliberately small.** `profiles.is_admin` (mirrors `is_bot`) is the whole model — a future admin power gates on the same boolean; it becomes a roles table only once one boolean can no longer express the set, not before. `lib/auth/admin.ts` `isAdminUser(supabase, userId)` is the ONE place app code asks "is this account an admin", so every admin-gated surface shares a single definition; it fails **closed** (null user or query error → `false`) and reads the public-readable `profiles` under the caller's own RLS, so it is safe on the public vendor page for a logged-out viewer.
- **First capability: editing bot-authored recon.** An admin gets the existing "· Edit" control on **bot** entries that aren't their own — never a real person's, the same line `0036`/`0040` draw by gating on `is_bot`. Scoped that way in all four layers that gate a recon edit: the RLS UPDATE policy (`admins update bot recon`, **additive** to the untouched author policy — permissive policies OR, so authorship and admin stay two separate capabilities), the `updateRecon` action, the edit page's render gate, and the card's control. **RLS is the boundary; the app-code checks are the friendly errors.** The write still runs on the RLS-enforced client (not the service role), so the DB enforces the bot-scope even if an app check were bypassed.
- **The control is `is_site_admin()` in SQL, `isAdminUser()` in TS** — keep them the same rule. The SQL helper is `STABLE SECURITY DEFINER` (reads `profiles` past RLS, cached per statement) and named `is_site_admin` so it never reads as the `is_admin` column inside a policy. Only Kiara ever sees the admin pill: it renders server-side, gated on `viewerIsAdmin`, and shows a neutral-stone "Admin · Edit" (green stays "My recon", i.e. *yours*). It replaces the report button on that card — reporting a curated entry to yourself is moot.
- **Not extended to flagged/removed entries.** The edit surface only appears on the active entries the vendor page lists, and RLS SELECT already hides non-active foreign entries from an admin, so admin editing matches exactly where the existing edit UI lives. Widening to moderation (read/edit flagged) would need SELECT-policy changes too — out of scope for now.


### Unit economics (`/portal/admin/economics`, 2026-12-25)
Admin-only revenue and costs: this month, by month, and cumulative. Same gate as the claims page (404 for a non-admin); linked from `/portal` for admins.
- **Revenue is read from Stripe, not our database** (`lib/economics/stripe.ts`), from balance transactions, because that one list holds charges, refunds, disputes and the fee Stripe kept. Nothing is mirrored, so a missed webhook cannot make revenue wrong. Stripe fees are counted as a cost automatically.
- **Every other cost is typed in** to `business_costs` (migration `0054`): once, monthly or yearly. Email receipts can add rows too, below.
- **Revenue is spread, costs are not** (Kiara, 2026-12-27; it was cash basis before). A $120 payment is $20 a month for six months from the month it was charged; "Cash collected" keeps the cash figure. A refund or dispute is matched to its charge: the months still to come lose their share, and what was already counted comes off the refund month. Costs, Stripe fees included, count in the month they were charged. The six months is `TERM_MONTHS`: **change it if a plan with another length is ever sold**. Months turn over at midnight Pacific (`BUSINESS_TIME_ZONE`).
- **No projection**, by request: the months, charts and totals stop at the current month. **Future booked revenue** (Kiara, 2026-12-27) is not one: it is the unearned part of payments already made, after refunds, and never assumes a renewal. **Monthly recurring revenue** is active subscriptions × `MONTHLY_PRICE_CENTS`, so **change that with the price**; a vendor who cancelled but has paid time left still counts until Stripe ends the subscription.
- **The Stripe read is kept (`unstable_cache`) and fetched again when it is over 7 days old, or on the Refresh button.** The page shows when it was fetched. If Stripe is down, the old numbers stay. The refresh is a route plus a page reload (`economics/refresh/route.ts`), not a Server Action, which hung. A deploy or a cache eviction can also cause a fetch. The ledger actions must not call `revalidatePath`, which would drop it too.
- **No entry is not zero.** An absent entry shows as a dash and a never-used category is named in a notice; a free tier is entered as $0 monthly. If Stripe or the ledger cannot be read, totals are hidden instead of shown wrong.
- **A price change is two rows**: end the old one, add the new one. Editing the amount would rewrite past months.
- The maths is `lib/economics/model.ts`, pure, checked by `scripts/test-economics.mjs`.
- **After a ledger write, use `useRefresh()` (`components/portal/economics/use-refresh.ts`), not a bare `router.refresh()`**, which left the old totals up about one time in eight.
- **Receipts come from an Apps Script, so the site never holds a Gmail key** (`scripts/receipts-apps-script/`, setup in its README; `lib/economics/receipts.ts`; migration `0055`). The script runs in the owner's Google account, matches a fixed sender list, and returns only service, amount, date, receipt number and message id. **Do not swap it for Gmail OAuth, and do not add subjects or bodies to the reply**: protecting the rest of the inbox is why it exists.
  - **A receipt counts only when an admin counts it**, because an email can be misread or faked. Counting adds a `once` row to `business_costs`. A receipt the ledger already covers (same category, month and amount) is not shown.
  - **Count all** (Meta bills in small steps, so many a day) takes every receipt except those with no readable amount and those in a month a repeating cost already covers, which may be the same bill at a new price.
  - Same 7-day rule and Refresh button as Stripe. A failed check is recorded too, so a broken script is not retried on every open; the page says it failed.
  - The Google, Supabase, Cloudflare and Meta patterns come from real emails. Meta bills another address, which auto-forwards its receipts; a hand-forwarded one has the wrong sender and is ignored. **Google Ads, Vercel, Resend, PostHog and Anthropic are guesses** until a real receipt is seen. The live script is a pasted copy: editing the repo file changes nothing until it is pasted and redeployed.
  - `scripts/test-receipts.mjs` runs the real `Code.gs` against made-up emails.

## Vendor Verification -- the paid tier (migrations `0042`-`0048`)

**Shipped and deployed.** Merged as PR #57 on 2026-09-13; `/portal` is live in
production and every migration through `0048` is applied to the hosted DB. The
plan is `docs/vendor-verification-plan.md`; the **as-built** record, phase by
phase, is `docs/vendor-verification-slice-notes.md` -- read that before changing
any of it, because it records what each slice deliberately left out.

- **`vendor_claims` / `vendor_listings` / `vendor_subscriptions` are one
  pipeline, and "verified" is a PREDICATE over all three** -- not a column
  anybody sets. `verified_vendor_ids()` (`0044`, SECURITY DEFINER with
  `search_path` pinned) is the single definition: an approved claim, an active
  subscription, AND a published listing. Flip `vendor_subscriptions.status` to
  `past_due` or `vendor_listings.published` to false and the badge plus the sort
  boost vanish everywhere at once. There is no cached copy to invalidate.
- **The definer functions exist because `vendor_subscriptions` is deny-all
  RLS.** A logged-out couple must still see who is verified, so the predicate is
  consumed through `verified_vendor_ids` / `vendor_is_verified` /
  `verified_listing_overrides` rather than by selecting the table. A plain
  select from the client cannot work and is not a bug to fix.
  - **pglite cannot prove that boundary** -- it has no `anon`/`authenticated`
    roles -- which is why `scripts/verified-rls-check.sql` exists and must be run
    on a real Supabase after any change to those functions. It is
    transaction-wrapped with a `ROLLBACK`, so it is safe on prod. The silent
    failure it guards against: everything looks right, but no vendor ever reads
    as verified in public.
- **`verified` is a within-partition sort key.** `lib/map/rank.ts` (extracted
  from `vendor-map.tsx` so the rule is node-testable) puts it immediately after
  `rank` and before `matched`, so a verified PARTIAL match never sorts above an
  unverified FULL match. Paying moves you up among your peers; it does not buy
  you past a better answer to what the couple asked for. `scripts/test-rank-order.mjs`
  asserts exactly that.
- **Filter overrides merge at READ time, and a draft never leaks.**
  `vendor_filters_in_bbox` (`0045`) left-joins a verified vendor's PUBLISHED
  `filter_overrides` over the extracted `vendors.filters`. Override wins,
  extracted survives where the override is silent, evidence quotes stay
  stripped. An unpublished listing contributes nothing -- which is what lets a
  vendor edit safely.
- **The portal sits outside the couple app on purpose.** `app/(portal)/` is its
  own route group: no bottom nav, `max-w-[760px]`, its own header, reusing the
  OTP auth. It is deliberately NOT in the `(app)` layout, so visiting it does
  not write `wr_seen` -- a vendor in the portal is not a couple using the
  product, and marking them as one would suppress the landing page they were
  sent to. Same reasoning as `/terms`.
- **`/portal/admin` returns `notFound()` for non-admins, not a 403** -- the
  route does not announce that it exists. It reads ALL claims through the
  service role because RLS shows a caller only their own.
- **Three endpoints are excluded from the proxy matcher, each for its own
  reason** (see `proxy.ts`): `api/map/vendors` and `api/vendor-photo` because a
  `Set-Cookie` would make them uncacheable, and `api/stripe-webhook` because it
  authenticates by Stripe signature over its RAW body and has no session to
  refresh.
- **The webhook must be registered on `www`, and Stripe does not follow
  redirects.** `weddingrecon.com` answers `308` to `www.weddingrecon.com`; a
  browser follows it, `curl -L` follows it, and Stripe records the `3xx` as a
  FAILED delivery. An endpoint registered on the apex reads as perfectly
  correct in the dashboard and never fires once. This is the same 308 that
  silently defeated the keep-alive workflow -- and note that the fix there
  (add `-L`) is exactly the fix NOT available here, so the URL itself has to be
  right. Canonical value:
  `https://www.weddingrecon.com/api/stripe-webhook`.
- **`HANDLED_EVENT_TYPES` (`lib/stripe/webhook-events.ts`) is the event
  contract**, and the registered endpoint is held to it by
  `npm run check:stripe-webhook`. The handler's `subscriptionIdFor` switch and
  that list are kept in step by `scripts/test-stripe-webhook-events.mjs` (23
  assertions, offline), so the registration check can never be asserting a set
  the handler has drifted away from.
- **`mirrorSubscription()` (`lib/stripe/sync.ts`) is the ONE writer of
  `vendor_subscriptions`**, shared by the webhook and by the billing action's
  reconcile path. Both have to produce identical state -- the reconcile path
  exists for when the webhook did not run, so a divergent shape would make the
  repair worse than the gap. It is also where a verification change reaches
  the MAP: when the status crosses `active` either way it drops the map's CDN
  cache (`purgeMapCache()`, `lib/map/purge.ts`), because the map is cached for
  an hour and a webhook has no browser to mark. A listing save and a claim
  revoke do the same, since published-ness and the approved claim are the
  other two legs of `verified_vendor_ids()`.
- **Checkout consults Stripe, not just our mirror.** `vendor_subscriptions` is
  written only by the webhook, so a missed delivery leaves it empty and the
  mirror alone reports "never paid" about someone who has paid -- and the
  portal then sells them a SECOND subscription. `startCheckout` therefore
  searches Stripe by `metadata['vendor_id']` first and mirrors anything it
  finds, which makes a missed delivery self-healing on the vendor's next
  visit. It fails OPEN on a search error (the mirror check is the primary
  guard; a Stripe search outage must not block every new vendor from
  subscribing).

### The public vendor entry point: `/for-vendors` (2026-09-20)

Every vendor link in the app -- the landing footer, the profile menu, and the
"Are you the owner?" line on a vendor page -- pointed at `/portal`, which is
auth-gated on its first line. So the pitch (`VerificationIntro`) lived BEHIND
the gate and a vendor who had never heard of Vendor Verification was dropped
straight onto a sign-in form with no idea what they were signing up for.

- **`/portal` is now the ROUTER, and that is why no entry point had to change.**
  Signed out it redirects to `/for-vendors` (the public pitch) instead of
  `/login`; signed in it renders the dashboard exactly as before. One rule
  decides for every surface, so a signed-in vendor never detours through
  marketing and a new link cannot be wired up wrong. Keep pointing new COLD
  vendor links at `/portal`, not at `/for-vendors`.
- **`/` returns a business-side browser to `/portal` (2026-10-11).** Reaching the
  portal dashboard signed in sets the `wr_vendor` cookie (`<MarkVendor>`), and
  the first-visit gate then sends a bare `weddingrecon.com` to `/portal` -- which
  resumes the dashboard signed in, or falls through to `/for-vendors` signed
  out. Set at every step including verified, never for admins, cleared only by
  the step-1 "Not a vendor? Back to Explore" link. Full rule:
  `docs/notes/landing-and-seo.md`.
- **But a CTA on `/for-vendors` must NOT point at `/portal`** -- the router sends a
  signed-out visitor to `/for-vendors`, so the button reloads the page it is on.
  Both "Get started" buttons shipped that way on 2026-09-20 and were caught by
  Kiara clicking one on the preview, not by any check: the href was right for
  every surface except the one it was on, and no test covers a redirect chain
  that terminates where it started. They now use `SIGN_IN_HREF`
  (`lib/vendors/content.ts`) -- `/login?from=/portal&back=/for-vendors`.
- **`/login` bounces an already-signed-in visitor to `from`**, which is what
  lets a STATIC page hand every account state the same href. The check is
  deliberately non-blocking (the form renders immediately; only a live session
  triggers the bounce) and runs once on mount, so it cannot fire against the
  session the OTP step itself just minted.
- **The pitch is ONE constant, not two copies.** `VERIFICATION_BENEFITS` lives
  in `lib/vendors/content.ts` and is rendered by both `/for-vendors` and the
  in-portal `VerificationIntro`. A vendor reads one before signing up and the
  other after; a second copy of the list would eventually promise them two
  different things. Price is still `lib/portal/verification.ts` -- never
  retyped in either place.
- **`/for-vendors` sits at the app root, not under `(app)`.** That layout mounts
  `<MarkVisited>`, and a vendor reading about verification is not a couple
  using the product -- marking them as one would suppress the landing page.
  Same reasoning as `/terms` and the portal.
- **It reads no cookies, so it stays statically prerendered** (`○` in the build
  output). Resolving auth state server-side to relabel the CTA would drop that,
  which is the trap `docs/notes/landing-and-seo.md` records for `/`. The
  redirect already routes every account state correctly, so the CTA does not
  need to know who is reading.
- **The page is deliberately SHORT** (trimmed 2026-09-20, Kiara): hero, the
  four benefits, the three steps, a contact line, closing CTA. A "what
  verification is not" section, a pricing band and a vendor FAQ were all built
  and then cut. Consequences to know before adding anything back: there is no
  longer any statement ON THIS PAGE that paying cannot change what couples
  wrote -- the couple-side landing FAQ still says it, so the two surfaces do
  not contradict, but the vendor-facing half of that promise is now unsaid. And
  the page carries **no JSON-LD at all**: the `FAQPage` node went with the FAQ,
  because structured data describing content the page does not render is a
  policy violation. Re-adding an FAQ means re-adding both.
- **Claims auto-approve with retroactive review** (`lib/notify/claim-report.ts`)
  -- if copy is ever written about the claim step, it must not promise an
  up-front review.
- **`/portal` is disallowed in `robots.ts`.** Its signed-out redirect happens
  mid-stream (the route has a `loading.tsx`, so the shell flushes `200` first
  and the redirect arrives in the body, not as a `307`), which means a crawler
  would otherwise index `/portal` as a duplicate of `/for-vendors`.
- **`/for-vendors` is a permanent redirect to `/for-vendors`** (`next.config.ts`) --
  it is the URL people guess, and an alias keeps the guess working without
  splitting ranking signals across two URLs. Only `/for-vendors` is in the sitemap.
- **Funnel:** `vendor_verify_link_clicked { source }` on the three entry links
  (the profile menu was untracked until now, so the old numbers under-count),
  then `vendor_portal_cta_clicked { placement }` on `/for-vendors`. Two hops,
  because the page between the link and the sign-in is otherwise invisible.

### Manual vendor entry must resolve a location (fixed 2026-09-20)

`PlacesCombobox` emits a `ManualSelection` as soon as a NAME is typed, with
`lat`/`lng` still null until a geocode suggestion is picked -- so the CALLER
decides when the entry is complete. That contract lived only in a comment, and
only one of its two callers honoured it: Add Recon blocked submit, the portal
claim form did not, and **neither server action checked at all**. A vendor who
typed their business name and skipped the location field got a row with no
point, which cannot appear on the Explore map (`vendors_in_bbox` needs one) and
does not come back from vendor search -- invisible except by direct link.

It reached a PAYING verified vendor (Enjoue Collection, claimed 2026-09-19),
whose row was given the Denver centroid by hand on 2026-09-20. **98 of 2,301
rows are still in that state, all `source=user`** -- not yet backfilled.

The rule is now `lib/vendor/manual-entry.ts`
(`MANUAL_LOCATION_ERROR` + `manualSelectionHasLocation`), called by all four
sites: both forms for the friendly error, both server actions for the actual
guard, since an action is callable without a form. It is a plain module and
deliberately NOT exported from the `"use client"` combobox -- Next turns every
export of a client module into a client reference, so a server action importing
it from there gets a stub it cannot call.

Same block, second bug: the pre-insert dedup did `.ilike("city", city || "")`,
and `ilike` on `""` never matches NULL, so an existing city-less row was never
found and a duplicate was created instead. Blank city now matches
`.is("city", null)`.

### The 2026-09-19 silent-verification outage

The failure the three checks above come from, because every symptom was in
production and every cause was in configuration.

Vendor Verification shipped on 2026-09-13. On 2026-09-19 a real vendor (Enjoue
Studio Events, plus a second business of theirs) claimed their listings, filled
them in, uploaded photos, set filter overrides, and paid. Nothing on the site
changed. The claim was approved and the listing rows were complete, but
`vendor_subscriptions` was **empty -- zero rows, whole table** -- so
`verified_vendor_ids()` returned nobody and not a single vendor read as
verified anywhere.

Three configuration faults, any one of which is sufficient on its own:

1. The apex `308` above.
2. The only endpoint registered on the account pointed at a **branch preview
   deployment** left over from the verification PR
   (`wedding-recon-git-claude-vendor-verified-slice-...vercel.app`), not
   production.
3. That endpoint subscribed to `customer.source.updated`,
   `customer.card.updated` and `customer.bank_account.updated` -- none of which
   the handler acts on -- while **omitting `customer.subscription.updated`**,
   which it does.

Two lessons worth keeping separate from the fixes. **Checking test mode proves
nothing about live mode**: the sandbox account looked healthy and real vendors
pay in live mode. And **the whole path was individually correct** -- handler,
predicate, RLS, SQL checks all passed, including the 20 assertions in
`scripts/test-verified-sql.mjs` -- because nothing tested that Stripe could
reach us at all. That gap is now `npm run check:stripe-webhook` plus the weekly
`.github/workflows/stripe-webhook-check.yml`.
- **The claim email is optional by design.** `lib/notify/claim-report.ts` sends
  via one `fetch` to Resend (no SDK dependency) and logs-and-continues when
  `RESEND_API_KEY` is unset, so a claim never fails because email did. The
  durable trail is the `vendor_claim_created` PostHog server event plus the row
  itself. Optional env: `RESEND_API_KEY`, `CLAIM_REPORT_EMAIL`,
  `CLAIM_REPORT_FROM`.

**Outstanding:** the signed-IN claim/admin flow has never been driven
end-to-end, because it needs a real OTP sign-in and could not be automated. The
six-step manual recipe is at the end of
`docs/vendor-verification-slice-notes.md`. The DB layer underneath it IS proven
(20 checks in `scripts/test-verified-sql.mjs` plus a live anon-path run).
