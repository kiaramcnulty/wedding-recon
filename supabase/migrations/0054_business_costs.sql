-- 0054_business_costs.sql
-- Unit economics dashboard (/portal/admin/economics): the cost ledger.
--
-- Revenue and Stripe fees are read live from Stripe, so they are not stored.
-- Every other cost (domain, Google APIs, email, hosting, ads) is entered by an
-- admin on the dashboard. One row is one charge, or one repeating charge:
--   once     charged in start_month only
--   monthly  charged every month from start_month
--   yearly   charged in the month of start_month, every year
-- end_month is the last month a repeating charge applies; null means ongoing.
-- Months are stored as the first day of the month. An amount of zero is
-- allowed and means a free tier, which is different from nothing entered.
--
-- RLS on with no policies: deny-all for every client role. The page and its
-- actions use the service role after checking that the caller is an admin.
--
-- NOTE: no apostrophes and no dollar-quote token in the comments of this file.
-- Not auto-applied - hand-apply in the Supabase SQL editor. Idempotent.

create table if not exists business_costs (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  amount_cents integer not null check (amount_cents >= 0),
  cadence text not null check (cadence in ('once', 'monthly', 'yearly')),
  start_month date not null check (extract(day from start_month) = 1),
  end_month date check (extract(day from end_month) = 1 and end_month >= start_month),
  note text,
  created_at timestamptz not null default now()
);

alter table business_costs enable row level security;

-- Supabase stopped granting this on its own for tables created after
-- 2026-10-30. Without it the dashboard gets permission denied.
grant select, insert, update, delete on public.business_costs to service_role;

-- Check after applying:
-- select count(*) from business_costs;   -- 0 rows, no error
