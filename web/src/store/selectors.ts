import type { HallState } from '../api/types';
import type { HallStoreState } from './reducer';

// Selectors must return stable references: a fresh [] on every call makes zustand re-render forever.
const NO_STAFF: HallState['staff_online'] = [];

export const selectConnection = (s: HallStoreState) => s.connection;
export const selectSeq = (s: HallStoreState) => s.seq;
export const selectHallName = (s: HallStoreState) => s.state?.hall.name ?? null;
export const selectStaffOnline = (s: HallStoreState) => s.state?.staff_online ?? NO_STAFF;
export const selectLastEcho = (s: HallStoreState) => s.lastEcho;
export const selectLastError = (s: HallStoreState) => s.lastError;
