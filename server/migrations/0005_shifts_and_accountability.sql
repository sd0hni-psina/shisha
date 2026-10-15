-- Shifts, escalation, backdated start and staff identity, tech.md §6 v13. Forward-only like 0001-0004.

-- +goose Up
-- Who worked when (tech.md §7 v13, P2). One open shift per staff member at a time.
create table shifts (
  id         uuid primary key default gen_random_uuid(),
  venue_id   uuid not null references venues(id) on delete cascade,
  staff_id   uuid not null references staff(id) on delete restrict,
  started_at timestamptz not null,
  ended_at   timestamptz,
  ended_by   uuid references staff(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index shifts_open_staff_key on shifts (staff_id) where ended_at is null;
create index shifts_venue_idx on shifts (venue_id, started_at desc);

-- Marks that the fifth scheduler step already paged an on-shift admin once for this event (P3).
alter table service_events add column escalated_at timestamptz;

-- How far started_at was backdated by "2 мин назад" / "5 мин назад" (P8). 0 for "Сейчас" and for
-- every hookah started before this migration.
alter table hookahs add column started_offset_sec int not null default 0
  check (started_offset_sec between 0 and 600);

-- confirmed_at is null for a new master the join code did not match to an existing one (P10);
-- merged_into points at the record a duplicate was folded into. Existing staff are grandfathered in
-- as confirmed: the rule only applies to masters who join after slice 8.
alter table staff
  add column confirmed_at timestamptz,
  add column merged_into  uuid references staff(id) on delete set null;
update staff set confirmed_at = created_at;
