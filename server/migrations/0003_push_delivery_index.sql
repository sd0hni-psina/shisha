-- Index for GET /push/subscriptions/current, tech.md §6 v11. Forward-only like 0001 and 0002.

-- +goose Up
-- Without it, "last sent push of this session" scans every delivery with status = 'sent'; the scan
-- grows with every event a venue ever ran.
create index push_deliveries_subscription_idx on push_deliveries (subscription_id, sent_at);
