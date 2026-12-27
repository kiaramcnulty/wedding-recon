-- 0055_cost_receipts.sql
-- Unit economics dashboard: billing receipts found in email.
--
-- The receipt script (scripts/receipts-apps-script) runs in the Google account
-- that gets the receipts and returns service, amount, date and receipt number.
-- They land here as pending. Nothing counts until an admin counts it, which
-- adds a row to business_costs (0054).
--
-- cost_receipts.id is the Gmail message id, so a repeat fetch adds nothing.
-- amount_cents is null when the amount could not be read from the email.
-- receipt_checks is one row per fetch: it decides when the next one is due and
-- lets the page say that the last one failed.
--
-- RLS on with no policies, as in 0054: service role only.
--
-- NOTE: no apostrophes and no dollar-quote token in the comments of this file.
-- Not auto-applied - hand-apply in the Supabase SQL editor. Idempotent.

create table if not exists cost_receipts (
  id text primary key,
  category text not null,
  amount_cents integer check (amount_cents >= 0),
  charged_on date not null,
  reference text,
  status text not null default 'pending' check (status in ('pending', 'counted', 'skipped')),
  created_at timestamptz not null default now()
);

create table if not exists receipt_checks (
  checked_at timestamptz primary key default now(),
  ok boolean not null
);

alter table cost_receipts enable row level security;
alter table receipt_checks enable row level security;

grant select, insert, update, delete on public.cost_receipts to service_role;
grant select, insert, update, delete on public.receipt_checks to service_role;

-- Check after applying:
-- select count(*) from cost_receipts;   -- 0 rows, no error
