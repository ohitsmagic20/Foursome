-- Trip Pass (one payment per trip) and package-quote requests (leads you pass to golf travel companies).
-- Run once in Supabase → SQL Editor → New query → Run. Safe to run again.
alter table trips add column if not exists pass jsonb;

create table if not exists leads (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid references trips(id) on delete set null,
  member_id   uuid,
  created_at  timestamptz not null default now(),
  name        text not null,
  email       text not null,
  phone       text,
  destination text,
  start_date  date,
  nights      int,
  golfers     int,
  rounds      int,
  budget      int,             -- per person, dollars
  lodging     text,            -- what kind of place they want
  notes       text,
  status      text not null default 'new',   -- new, sent, won, lost
  partner     text                            -- who you sent it to
);
alter table leads enable row level security;   -- only the app's server (secret key) can read or write
create index if not exists leads_created on leads (created_at desc);
notify pgrst, 'reload schema';
