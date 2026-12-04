import { isHourlyStart, isValidDateKey, reservationIntervals } from './ManilaTime.ts';

export const RESERVATION_LEDGER_SCHEMA_VERSION = 2 as const;

/** One ledger document is reserved for each branch and Manila calendar date. */
export interface ReservationLedger {
  branchId: string;
  dateKey: string;
  schemaVersion: typeof RESERVATION_LEDGER_SCHEMA_VERSION;
  /** Keys are encoded doctor ID plus HHmm; values are appointment references. */
  reservations: Record<string, string>;
  /** HHmm -> true. This map is authoritative for new date-specific blocks. */
  blockedIntervals: Record<string, boolean>;
  /** Date-specific closure state is co-located with reservations for atomic updates. */
  isClosed: boolean;
  /** Preserves the existing closure-reason workflow without a second writable copy. */
  closedReason: string | null;
  /** Security Rules use this operation marker to link ledger deltas to atomic appointment writes. */
  lastMutation: LedgerMutation | null;
  /** Links Staff-managed date exceptions to their immutable activity record. */
  lastActivityId?: string;
}

export interface LedgerMutation {
  kind: 'reserve' | 'release' | 'move' | 'exception';
  key: string;
  reference: string;
  previousKey?: string;
  previousReference?: string;
}

export class ReservationConflictError extends Error {
  constructor(message = 'That doctor is no longer available for the selected time.') {
    super(message);
    this.name = 'ReservationConflictError';
  }
}

export function reservationLedgerDocumentId(branchId: string, dateKey: string): string {
  if (!branchId.trim()) throw new RangeError('A branch is required for a reservation ledger.');
  if (!isValidDateKey(dateKey)) throw new RangeError('The reservation ledger requires a valid Manila date.');
  return `${branchId}__${dateKey}`;
}

export function createReservationLedger(branchId: string, dateKey: string): ReservationLedger {
  reservationLedgerDocumentId(branchId, dateKey);
  return {
    branchId,
    dateKey,
    schemaVersion: RESERVATION_LEDGER_SCHEMA_VERSION,
    reservations: {},
    blockedIntervals: {},
    isClosed: false,
    closedReason: null,
    lastMutation: null
  };
}

export function reservationLedgerKey(doctorId: string, time: string): string {
  if (!doctorId.trim()) throw new RangeError('A doctor is required for a specific reservation.');
  if (!isHourlyStart(time)) throw new RangeError('Reservations must start on the hourly schedule.');
  const hour = Number(time.slice(0, 2));
  return `${doctorId}__${String(hour).padStart(2, '0')}00`;
}

export function legacyReservationKey(time: string): string {
  if (!isHourlyStart(time)) throw new RangeError('Legacy reservations must start on the hourly schedule.');
  return `legacy__${String(Number(time.slice(0, 2))).padStart(2, '0')}00`;
}

function copyLedger(ledger: ReservationLedger): ReservationLedger {
  return { ...ledger, reservations: { ...ledger.reservations } };
}

function keysFor(ledger: ReservationLedger, doctorId: string, start: string, durationMinutes: number) {
  return reservationIntervals(ledger.dateKey, start, durationMinutes)
    .map(interval => reservationLedgerKey(doctorId, interval.time));
}

export function reserveLedgerIntervals(
  ledger: ReservationLedger,
  doctorId: string,
  start: string,
  durationMinutes: number,
  appointmentReference: string
): ReservationLedger {
  if (!appointmentReference.trim()) throw new RangeError('An appointment reference is required.');
  const keys = keysFor(ledger, doctorId, start, durationMinutes);
  for (const key of keys) {
    const currentOwner = ledger.reservations[key];
    if (currentOwner && currentOwner !== appointmentReference) throw new ReservationConflictError();
  }
  const next = copyLedger(ledger);
  for (const key of keys) next.reservations[key] = appointmentReference;
  return next;
}

export function releaseLedgerIntervals(
  ledger: ReservationLedger,
  doctorId: string,
  start: string,
  durationMinutes: number,
  appointmentReference: string
): ReservationLedger {
  const keys = keysFor(ledger, doctorId, start, durationMinutes);
  for (const key of keys) {
    if (ledger.reservations[key] !== appointmentReference) {
      throw new ReservationConflictError('The reservation does not belong to this appointment.');
    }
  }
  const next = copyLedger(ledger);
  for (const key of keys) delete next.reservations[key];
  return next;
}

/** Replaces one appointment's intervals while preserving every other ledger reservation. */
export function moveLedgerIntervals(
  ledger: ReservationLedger,
  appointmentReference: string,
  oldReservation: { doctorId: string; start: string; durationMinutes: number },
  nextReservation: { doctorId: string; start: string; durationMinutes: number }
): ReservationLedger {
  const oldKeys = keysFor(ledger, oldReservation.doctorId, oldReservation.start, oldReservation.durationMinutes);
  const nextKeys = keysFor(ledger, nextReservation.doctorId, nextReservation.start, nextReservation.durationMinutes);
  for (const key of oldKeys) {
    if (ledger.reservations[key] !== appointmentReference) {
      throw new ReservationConflictError('The current reservation does not belong to this appointment.');
    }
  }
  const next = copyLedger(ledger);
  for (const key of oldKeys) delete next.reservations[key];
  for (const key of nextKeys) {
    const currentOwner = next.reservations[key];
    if (currentOwner && currentOwner !== appointmentReference) throw new ReservationConflictError();
    next.reservations[key] = appointmentReference;
  }
  return next;
}
