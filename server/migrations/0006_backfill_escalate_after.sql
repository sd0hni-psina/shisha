-- Stored plans predate escalate_after_sec, tech.md §6 v14. Forward-only like 0001-0005.

-- +goose Up
-- Starting a hookah validates the venue's plan, so a plan without the threshold of slice 8 would refuse
-- every start until the owner saved the settings again. 180 is the default plan's value; a venue with a
-- tight missed_after_sec gets the largest one that fits, and room is made when not even the minimum does.
-- hookahs.plan_snapshot stays as it is: a live hookah runs on the plan it started with.
update venues set service_plan = service_plan || jsonb_build_object(
  'escalate_after_sec', greatest(30, least(180,
    (service_plan->>'missed_after_sec')::int - (service_plan->>'grace_sec')::int - 1)),
  'missed_after_sec', greatest((service_plan->>'missed_after_sec')::int, (service_plan->>'grace_sec')::int + 31))
where service_plan ? 'missed_after_sec'
  and service_plan ? 'grace_sec'
  and not service_plan ? 'escalate_after_sec';
