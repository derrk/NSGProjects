-- Run this only AFTER the multi-show build is deployed and working.
--
-- 0009 left a default of 'jan-2027' on every event_id so the previous build
-- kept working during the rollout. Once the new code is live every write names
-- its show explicitly, and leaving the default in place would quietly file a
-- stray row under January instead of failing loudly.

begin;

alter table reservations       alter column event_id drop default;
alter table reservation_tables alter column event_id drop default;
alter table blocked_tables     alter column event_id drop default;
alter table ticket_orders      alter column event_id drop default;

commit;
