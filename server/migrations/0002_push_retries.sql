-- Push delivery retries and send time, tech.md §6 v7. Forward-only like 0001.

-- +goose Up
-- retries counts the retries after a 429, a 5xx or no answer; retry_at holds the delivery back until
-- then; sent_at is when the push service took it, for the last sent push in the profile.
alter table push_deliveries
  add column retries  int not null default 0 check (retries between 0 and 3),
  add column retry_at timestamptz,
  add column sent_at  timestamptz;
