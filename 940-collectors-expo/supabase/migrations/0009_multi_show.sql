-- 940 Collector's Expo — run more than one show at a time.
-- Run this in the Supabase SQL editor (Dashboard -> SQL -> New query -> Run).
--
-- Safe to run on a live site, and safe to run twice. It is also BACKWARD
-- COMPATIBLE on purpose: every event_id column gets a default of the January
-- show, so the code that is deployed right now keeps working normally between
-- running this and shipping the multi-show build. Drop the defaults later with
-- 0010 once the new code is live.
--
-- The important change is the double-booking guard. Today it is
--   unique (table_number) where active
-- which is global: table 29 sold for January also blocks table 29 for March.
-- It becomes unique (event_id, table_number) where active.

begin;

-- 1. The shows themselves -----------------------------------------------
create table if not exists events (
  id          text primary key,            -- slug, matches app/lib/shows.ts
  name        text not null,
  event_date  date not null,
  venue_name  text not null,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

insert into events (id, name, event_date, venue_name, sort_order) values
  ('jan-2027', 'January 2027', '2027-01-23', 'Ray Clymer Exhibit Hall', 1),
  ('mar-2027', 'March 2027',   '2027-03-27', 'Ray Clymer Exhibit Hall', 2)
on conflict (id) do nothing;

alter table events enable row level security;

-- 2. Attach the existing data to the January show ------------------------
-- Everything booked so far is for January, so backfill to it, then make the
-- column required. The default keeps today's code working until the new build
-- ships; 0010 removes it.
alter table reservations       add column if not exists event_id text references events(id);
alter table reservation_tables add column if not exists event_id text references events(id);
alter table blocked_tables     add column if not exists event_id text references events(id);
alter table ticket_orders      add column if not exists event_id text references events(id);

update reservations       set event_id = 'jan-2027' where event_id is null;
update reservation_tables set event_id = 'jan-2027' where event_id is null;
update blocked_tables     set event_id = 'jan-2027' where event_id is null;
update ticket_orders      set event_id = 'jan-2027' where event_id is null;

alter table reservations       alter column event_id set default 'jan-2027';
alter table reservation_tables alter column event_id set default 'jan-2027';
alter table blocked_tables     alter column event_id set default 'jan-2027';
alter table ticket_orders      alter column event_id set default 'jan-2027';

alter table reservations       alter column event_id set not null;
alter table reservation_tables alter column event_id set not null;
alter table blocked_tables     alter column event_id set not null;
alter table ticket_orders      alter column event_id set not null;

-- 3. Make the double-booking guard per-show -------------------------------
-- Guard first: if two active rows somehow shared a table within one show the
-- new index would fail anyway, so fail loudly with something readable.
do $$
declare dupes integer;
begin
  select count(*) into dupes from (
    select event_id, table_number from reservation_tables
    where active group by event_id, table_number having count(*) > 1
  ) d;
  if dupes > 0 then
    raise exception 'Found % table(s) double-booked within one show. Resolve these before migrating.', dupes;
  end if;
end $$;

drop index if exists uniq_active_table;
create unique index if not exists uniq_active_table_per_event
  on reservation_tables (event_id, table_number)
  where active;

create index if not exists idx_restables_event on reservation_tables (event_id, active);
create index if not exists idx_reservations_event on reservations (event_id, status);
create index if not exists idx_ticket_orders_event on ticket_orders (event_id, status);

-- 4. Blocked tables are per-show too --------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    where t.relname = 'blocked_tables' and c.contype = 'p'
      and (select count(*) from unnest(c.conkey)) = 2
  ) then
    alter table blocked_tables drop constraint if exists blocked_tables_pkey;
    alter table blocked_tables add primary key (event_id, table_number);
  end if;
end $$;

-- 5. Promo codes may be scoped to one show, or left null for all of them ---
alter table promo_codes add column if not exists event_id text references events(id);

commit;
