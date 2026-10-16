// Shared types of tech.md §11 (v2 to v7). Field names are snake_case on the wire and here alike:
// no conversion at the boundary. A field appears in tech.md first, then here.

export type Role = 'owner' | 'admin' | 'master';
export type Theme = 'dark' | 'light';
export type ObjectKind = 'table' | 'bar_seat' | 'partition';
export type Shape = 'rect' | 'circle';
export type TableStatus = 'free' | 'green' | 'yellow' | 'red';
export type HookahState = 'active' | 'expired' | 'finished';
export type EventKind = 'check' | 'shake' | 'replace' | 'bowl' | 'expire' | 'custom';
export type EventState = 'pending' | 'due' | 'confirmed' | 'missed' | 'cancelled';
export type FinishReason = 'guest_left' | 'replaced' | 'mistake' | 'shift_end';

export type PlanStep = {
  kind: EventKind;
  title: string;
  offset_sec: number;
  repeat_every_sec?: number;
};

export type Plan = {
  version: number;
  steps: PlanStep[];
  warn_before_sec: number;
  grace_sec: number;
  missed_after_sec: number;
  // v13: counted from when a task turns red (due_at + grace_sec); gates escalation and claim release.
  escalate_after_sec: number;
  push_repeat_sec: number;
  push_max_attempts: number;
};

export type HallObject = {
  id: string; hall_id: string; kind: ObjectKind; label: string; shape: Shape;
  x: number; y: number; w: number; h: number; rotation: number; seats: number;
};

export type ServiceEvent = {
  id: string; hookah_id: string; seq: number; kind: EventKind; title: string;
  due_at: string; state: EventState;
  claimed_by: string | null; claimed_by_name: string | null; claimed_at: string | null;
  confirmed_by: string | null; confirmed_by_name: string | null; confirmed_at: string | null;
  confirmed_early: boolean;
};

export type Hookah = {
  id: string; object_id: string; hall_id: string; state: HookahState;
  started_at: string; expires_at: string; finished_at: string | null;
  started_by: string; started_by_name: string;
  // v13: seconds started_at was backdated by "2 мин назад" / "5 мин назад" (P8); 0 for "Сейчас".
  started_offset_sec: number;
  status: TableStatus;
  // v6: thresholds of the hookah's own plan_snapshot, for the status between messages
  warn_before_sec: number; grace_sec: number;
  events: ServiceEvent[];
};

export type Staff = {
  id: string; venue_id: string; display_name: string;
  role: Role; theme: Theme; blocked: boolean;
  // v13: a master POST /join did not match waits here until an administrator confirms them (P10).
  confirmed: boolean;
  merged_into: string | null;
  merged_into_name: string | null;
  // v13: whether the caller's own shift is open right now (P2); null shift_started_at when it is not.
  on_shift: boolean;
  shift_started_at: string | null;
};

export type Venue = {
  id: string; name: string; join_code: string; timezone: string;
};

export type Hall = {
  id: string; venue_id: string; name: string;
  field_w: number; field_h: number; sort_order: number;
};

// GET /me
export type Me = { staff: Staff; venue: Venue; halls: Hall[] };

// GET /halls/{hall_id}/state and the data of state.snapshot
export type HallState = {
  server_time: string;
  hall: Hall;
  plan: Plan;
  objects: HallObject[];
  hookahs: Hookah[];
  staff_online: { id: string; display_name: string }[];
};

// v4: POST /auth/register, POST /auth/login
export type AccountSession = { access_token: string; venue: Venue };

// v4: POST /join
export type JoinSession = { access_token: string; venue: Venue; halls: Hall[] };

// v4: POST /auth/refresh
export type AccessToken = { access_token: string };

// v4: POST /push/subscriptions; DELETE takes the endpoint only
export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  standalone: boolean;
};

// v4: POST /venues/current/rotate-code
export type JoinCode = { join_code: string };

// v5: POST /halls; PATCH /halls/{hall_id} takes any of the fields
export type HallInput = { name: string; field_w: number; field_h: number; sort_order: number };

// v5: POST /halls/{hall_id}/objects
export type ObjectInput = {
  kind: ObjectKind; label: string; shape: Shape;
  x: number; y: number; w: number; h: number; rotation: number; seats: number;
};

// v5: PATCH /objects/{object_id}; the kind never changes after creation
export type ObjectPatch = Partial<Omit<ObjectInput, 'kind'>>;

// v5: PUT /halls/{hall_id}/layout
export type ObjectGeometry = { id: string; x: number; y: number; w: number; h: number; rotation: number };
export type LayoutInput = { objects: ObjectGeometry[] };

// v5: data of layout.updated
export type LayoutUpdated = { hall_id: string; hall: Hall; objects: HallObject[] };

// v6: POST /hookahs/{hookah_id}/transfer
export type TransferInput = { to_object_id: string };

// v6: POST /hookahs/{hookah_id}/finish
export type FinishInput = { reason: FinishReason };

// GET /push/subscriptions/current (v7)
export type PushState = { subscribed: boolean; last_sent_at: string | null };

// v8: PATCH /staff/{staff_id}; the owner role is never handed out. v13 adds display_name, trimmed
// and length-checked the same way POST /join's is.
export type StaffPatch = { role?: 'master' | 'admin' | null; blocked?: boolean | null; display_name?: string | null };

// v8: details of plan_invalid. v13 adds escalate_after_range.
export type PlanInvalidReason =
  | 'steps_count' | 'step_kind_invalid' | 'step_title_length' | 'step_offset_range' | 'step_repeat_range'
  | 'expire_missing' | 'expire_duplicate' | 'expire_repeat' | 'expire_not_last'
  | 'grace_range' | 'warn_before_range' | 'missed_after_range' | 'push_repeat_range' | 'push_attempts_range'
  | 'escalate_after_range';
export type PlanInvalidDetails = { reason: PlanInvalidReason; field: string };

// v13: Shift (P2).
export type Shift = { id: string; staff_id: string; started_at: string; ended_at: string | null; ended_by: string | null };

// v13: POST /staff/{staff_id}/merge (P10)
export type MergeInput = { into_staff_id: string };

// v13: GET /staff/{staff_id}/sessions (T6)
export type StaffSession = { id: string; user_agent: string | null; created_at: string; last_seen_at: string };

// v13: POST /objects/{object_id}/hookah (P8)
export type StartHookahInput = { started_offset_sec?: number };
