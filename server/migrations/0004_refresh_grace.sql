-- Refresh rotation grace window, tech.md §6 v12 and §8 v12. Forward-only like 0001-0003.

-- +goose Up
-- A lost response to POST /auth/refresh otherwise logs the master out: the server already rotated
-- but the client still holds the old cookie. prev_refresh_hash lets a retry within 60s of the last
-- rotation (staff_sessions.last_seen_at) succeed instead of 401.
alter table staff_sessions
  add column prev_refresh_hash text;
