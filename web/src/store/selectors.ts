import type { HallState } from '../api/types';
import type { HallStoreState } from './reducer';

// Selectors must return stable references: a fresh [] on every call makes zustand re-render forever.
const NO_STAFF: HallState['staff_online'] = [];
const NO_OBJECTS: HallState['objects'] = [];
const NO_HOOKAHS: HallState['hookahs'] = [];

export const selectConnection = (s: HallStoreState) => s.connection;
export const selectHallId = (s: HallStoreState) => s.hallId;
export const selectSeq = (s: HallStoreState) => s.seq;
export const selectHallName = (s: HallStoreState) => s.state?.hall.name ?? null;
export const selectStaffOnline = (s: HallStoreState) => s.state?.staff_online ?? NO_STAFF;
export const selectLastEcho = (s: HallStoreState) => s.lastEcho;
export const selectLastError = (s: HallStoreState) => s.lastError;
export const selectHall = (s: HallStoreState) => s.state?.hall ?? null;
export const selectObjects = (s: HallStoreState) => s.state?.objects ?? NO_OBJECTS;
export const selectHookahs = (s: HallStoreState) => s.state?.hookahs ?? NO_HOOKAHS;
export const selectPlan = (s: HallStoreState) => s.state?.plan ?? null;
export const selectDueAlert = (s: HallStoreState) => s.dueAlert;
export const selectStaleClient = (s: HallStoreState) => s.staleClient;
