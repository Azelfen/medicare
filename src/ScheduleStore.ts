import { collection, doc, getDoc, getDocs, query, runTransaction, where } from 'firebase/firestore';
import { db } from './firebase';
import { prepareAdminActivity } from './ActivityRecording';
import { prepareStaffScheduleActivity } from './ActivityRecording';
import { createReservationLedger } from './ReservationLedger';
import { reservationLedgerKey } from './ReservationLedger';
import { doctorCanCoverReservation, doctorUnavailableDateRef } from './doctorstorage';
import type { Doctor } from './doctorstorage';
import {
  bookingDateError,
  configuredHourlyBookingStartLabels,
  isValidOperatingWindow,
  isOperatingDay,
  parseAppointmentStart,
  parseClockMinutes,
  reservationIntervalCount,
  reservationIntervals,
  isValidDateKey
} from './ManilaTime';
import type { ClinicWeekday } from './ManilaTime';

export interface ClosedDate {
  dateKey: string;
  reason: string;
}

export interface Schedule {
  open: string;
  close: string;
  duration: 30 | 60;
  operatingDays: ClinicWeekday[];
  blockedSlots: string[];
  /** Hourly HHmm starts disabled across every operating day at this branch. */
  unavailableSlots: string[];
  closedDates: ClosedDate[];
  legacyClosedDateKeys?: Record<string, string>;
  legacyClosedDateCount?: number;
  /** False when the values are only display defaults and were never configured for this branch. */
  hoursConfigured?: boolean;
}

export interface Slot {
  label: string;
  state: 'available' | 'unavailable';
}

export interface DoctorBookableSlot extends Slot {
  doctorIds: string[];
}

const displayDefaults: Schedule = { open: '', close: '', duration: 60, operatingDays: [], blockedSlots: [], unavailableSlots: [], closedDates: [], hoursConfigured: false };

const WEEKDAYS: readonly ClinicWeekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function validOperatingDays(value: unknown): ClinicWeekday[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((day): day is ClinicWeekday => WEEKDAYS.includes(day as ClinicWeekday)))];
}

export interface BookedSlot {
  dateKey: string;
  slotKey: string;
  slot: string;
}

export interface ReservedInterval {
  dateKey: string;
  slotKey: string;
}

export interface DateExceptionState {
  blockedIntervals: string[];
  isClosed: boolean;
  closedReason: string;
  initialized: boolean;
}

function scheduleFromData(data?: Partial<Schedule>): Schedule {
  const open = typeof data?.open === 'string' ? data.open : displayDefaults.open;
  const close = typeof data?.close === 'string' ? data.close : displayDefaults.close;
  const operatingDays = validOperatingDays(data?.operatingDays);
  const legacyClosedDateKeys = data?.legacyClosedDateKeys && typeof data.legacyClosedDateKeys === 'object'
    ? { ...data.legacyClosedDateKeys }
    : undefined;
  const rawClosedDates = Array.isArray(data?.closedDates) ? [...data.closedDates] : [];
  return {
    open,
    close,
    duration: data?.duration === 30 ? 30 : 60,
    operatingDays,
    blockedSlots: Array.isArray(data?.blockedSlots) ? [...data.blockedSlots] : [],
    unavailableSlots: Array.isArray(data?.unavailableSlots)
      ? data.unavailableSlots.filter((key): key is string => typeof key === 'string' && /^([01][0-9]|2[0-3])00$/.test(key))
      : [],
    // Once indexed, only entries still present in this security projection are
    // currently closed. The original array remains untouched in Firestore.
    closedDates: legacyClosedDateKeys
      ? rawClosedDates.filter(item => item && item.dateKey in legacyClosedDateKeys)
      : rawClosedDates,
    legacyClosedDateCount: rawClosedDates.length,
    ...(legacyClosedDateKeys ? { legacyClosedDateKeys } : {}),
    hoursConfigured: typeof data?.open === 'string' && typeof data.close === 'string'
      && isValidOperatingWindow(open, close) && operatingDays.length > 0
  };
}

function scheduleForFirestore(schedule: Schedule) {
  return {
    open: schedule.open,
    close: schedule.close,
    duration: schedule.duration,
    operatingDays: schedule.operatingDays
  };
}

async function changeSchedule(
  branchId: string,
  change: (schedule: Schedule) => Schedule,
  configureHours = false,
  activity?: Awaited<ReturnType<typeof prepareAdminActivity>>
): Promise<Schedule> {
  const reference = doc(db, 'schedules', branchId);
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(reference);
    const current = scheduleFromData(snapshot.exists() ? snapshot.data() as Partial<Schedule> : undefined);
    if (!configureHours && !current.hoursConfigured) {
      throw new Error('Set and save this branch’s operating hours before editing blocked times or closed dates.');
    }
    const updated = change(current);
    const data = {
      ...scheduleForFirestore({ ...updated, hoursConfigured: true }),
      ...(activity ? { lastActivityId: activity.activityId } : {})
    };
    if (snapshot.exists()) transaction.set(reference, data, { merge: true });
    else transaction.set(reference, { ...data, blockedSlots: [], closedDates: [] });
    if (activity) transaction.set(activity.activityRef, activity.record);
    return updated;
  });
}

export async function saveScheduleHours(branchId: string, hours: Pick<Schedule, 'open' | 'close' | 'operatingDays'>) {
  const operatingDays = validOperatingDays(hours.operatingDays);
  if (!isValidOperatingWindow(hours.open, hours.close)) {
    throw new Error('Enter valid branch opening and closing times.');
  }
  if (operatingDays.length === 0 || operatingDays.length !== hours.operatingDays.length) {
    throw new Error('Select at least one valid operating day.');
  }
  const activity = await prepareAdminActivity({
    action: 'schedule.updated', targetType: 'schedule', targetId: branchId,
    targetName: 'Branch schedule', branchId
  });
  return changeSchedule(branchId, current => ({ ...current, ...hours, operatingDays, hoursConfigured: true }), true, activity);
}

/** Enables or disables one hourly appointment start across all branch dates. */
export async function updateRecurringUnavailableSlot(branchId: string, slotKey: string, unavailable: boolean) {
  if (!/^([01][0-9]|2[0-3])00$/.test(slotKey)) throw new Error('Choose a valid hourly appointment time.');
  const activity = await prepareStaffScheduleActivity(branchId, unavailable ? 'schedule.slotUnavailable' : 'schedule.slotAvailable');
  if (!activity) throw new Error('Sign in with an active Staff account to change branch availability.');
  const scheduleRef = doc(db, 'schedules', branchId);
  const branchRef = doc(db, 'branches', branchId);
  return runTransaction(db, async transaction => {
    const [snapshot, branchSnapshot] = await Promise.all([transaction.get(scheduleRef), transaction.get(branchRef)]);
    if (!snapshot.exists() || !branchSnapshot.exists()) throw new Error('This branch has no saved operating hours. Ask an Admin to configure them.');
    const current = scheduleFromData({ ...(snapshot.data() as Partial<Schedule>), unavailableSlots: branchSnapshot.data().unavailableSlots });
    if (!current.hoursConfigured) throw new Error('This branch has no saved operating hours. Ask an Admin to configure them.');
    if (!hourlySlotLabels(current, 60).some(label => slotKeyOf(label) === slotKey)) {
      throw new Error('That time is outside the branch’s available appointment times.');
    }
    const existing = new Set(current.unavailableSlots);
    if (existing.has(slotKey) === unavailable) return current;
    if (unavailable) existing.add(slotKey);
    else existing.delete(slotKey);
    const next = [...existing].sort();
    transaction.update(branchRef, { unavailableSlots: next, lastActivityId: activity.activityId });
    transaction.set(activity.activityRef, activity.record(slotKey, `Recurring slot ${slotKey}`));
    return { ...current, unavailableSlots: next };
  });
}

export async function updateBlockedSlots(branchId: string, add: string[], remove: string[]) {
  const grouped = new Map<string, { add: string[]; remove: string[] }>();
  for (const value of add) {
    const [dateKey, label] = splitException(value);
    const entry = grouped.get(dateKey) ?? { add: [], remove: [] };
    entry.add.push(slotKeyOf(label));
    grouped.set(dateKey, entry);
  }
  for (const value of remove) {
    const [dateKey, label] = splitException(value);
    const entry = grouped.get(dateKey) ?? { add: [], remove: [] };
    entry.remove.push(slotKeyOf(label));
    grouped.set(dateKey, entry);
  }

  for (const [dateKey, change] of grouped) {
    const existingBooked = await getDocs(query(collection(db, 'slots'), where('branchId', '==', branchId), where('dateKey', '==', dateKey)));
    const legacyBookedKeys = new Set(existingBooked.docs.filter(item => !item.id.includes('__')).map(item => item.data().slotKey as string));
    if (change.add.some(key => legacyBookedKeys.has(key))) throw new Error('A requested interval contains an existing legacy appointment.');
    const activityAction = change.add.length && change.remove.length ? 'schedule.exceptionsUpdated'
      : change.add.length ? 'schedule.blocked' : 'schedule.unblocked';
    const activity = await prepareStaffScheduleActivity(branchId, activityAction);
    await runTransaction(db, async transaction => {
      const scheduleRef = doc(db, 'schedules', branchId);
      const ledgerRef = doc(db, 'slots', `${branchId}__${dateKey}`);
      const scheduleSnapshot = await transaction.get(scheduleRef);
      const ledgerSnapshot = await transaction.get(ledgerRef);
      const schedule = scheduleFromData(scheduleSnapshot.exists() ? scheduleSnapshot.data() as Partial<Schedule> : undefined);
      if (!schedule.hoursConfigured) throw new Error('Set and save this branch’s operating hours before editing blocked times.');
      const legacyClosed = schedule.closedDates.some(item => item.dateKey === dateKey);
      const ledger = readLedger(branchId, dateKey, ledgerSnapshot.exists() ? ledgerSnapshot.data() : undefined, schedule);
      if (ledger.isClosed && change.add.length) throw new Error('This date is closed. Reopen it before adding blocked intervals.');
      if ((legacyClosed || ledger.isClosed) && change.add.length) throw new Error('This date is closed. Reopen it before adding blocked intervals.');
      const blockedIntervals = { ...ledger.blockedIntervals };
      change.add.forEach(key => { blockedIntervals[key] = true; });
      change.remove.forEach(key => { delete blockedIntervals[key]; });
      transaction.set(ledgerRef, {
        ...ledger,
        blockedIntervals,
        lastMutation: null,
        ...(activity ? { lastActivityId: activity.activityId } : {})
      });
      if (activity) transaction.set(activity.activityRef, activity.record(dateKey, `Schedule exceptions ${dateKey}`));
    });
  }
}

export async function updateClosedDate(branchId: string, dateKey: string, reason: string | null) {
  const existingBooked = reason !== null
    ? await getDocs(query(collection(db, 'slots'), where('branchId', '==', branchId), where('dateKey', '==', dateKey)))
    : null;
  const hasLegacyReservations = existingBooked?.docs.some(item => !item.id.includes('__')) ?? false;
  if (hasLegacyReservations) throw new Error('This date contains existing appointments. The closure was not saved.');
  const activity = await prepareStaffScheduleActivity(branchId, reason === null ? 'schedule.reopened' : 'schedule.closed');
  await runTransaction(db, async transaction => {
    const scheduleRef = doc(db, 'schedules', branchId);
    const ledgerRef = doc(db, 'slots', `${branchId}__${dateKey}`);
    const scheduleSnapshot = await transaction.get(scheduleRef);
    const ledgerSnapshot = await transaction.get(ledgerRef);
    const schedule = scheduleFromData(scheduleSnapshot.exists() ? scheduleSnapshot.data() as Partial<Schedule> : undefined);
    if (!schedule.hoursConfigured) throw new Error('Set and save this branch’s operating hours before editing closed dates.');
    const ledger = readLedger(branchId, dateKey, ledgerSnapshot.exists() ? ledgerSnapshot.data() : undefined, schedule);
    if (reason !== null && Object.keys(ledger.reservations).length > 0) {
      throw new Error('This date contains existing appointments. The closure was not saved.');
    }
    transaction.set(ledgerRef, {
      ...ledger,
      isClosed: reason !== null,
      closedReason: reason?.trim() || null,
      lastMutation: null,
      ...(activity ? { lastActivityId: activity.activityId } : {})
    });
    if (activity) transaction.set(activity.activityRef, activity.record(dateKey, `Branch closure ${dateKey}`));
    if (reason === null && schedule.legacyClosedDateKeys && dateKey in schedule.legacyClosedDateKeys) {
      const remainingLegacyClosures = { ...schedule.legacyClosedDateKeys };
      delete remainingLegacyClosures[dateKey];
      transaction.update(scheduleRef, {
        legacyClosedDateKeys: remainingLegacyClosures,
        legacyClosureMutation: { dateKey, action: 'reopen' }
      });
    }
  });
}

/**
 * Non-destructively indexes historical closedDates and closes their ledgers.
 * It must be invoked deliberately by an Admin after review; this function is
 * never called during reads or booking. Original schedule.closedDates remain.
 */
export async function backfillLegacyClosedDateIndex(branchId: string): Promise<number> {
  if (!branchId.trim()) throw new Error('A branch is required to index legacy closures.');
  const scheduleRef = doc(db, 'schedules', branchId);
  const initial = await getDoc(scheduleRef);
  if (!initial.exists()) throw new Error('The branch schedule does not exist.');
  const scheduleData = initial.data();
  const legacyDates = Array.isArray(scheduleData.closedDates) ? scheduleData.closedDates as ClosedDate[] : [];
  const index = scheduleData.legacyClosedDateKeys && typeof scheduleData.legacyClosedDateKeys === 'object'
    ? { ...scheduleData.legacyClosedDateKeys as Record<string, string> }
    : {};
  for (const closure of legacyDates) {
    if (!closure || !isValidDateKey(closure.dateKey) || typeof closure.reason !== 'string') {
      throw new Error('A legacy closed date has invalid date or reason data. No index was written.');
    }
    index[closure.dateKey] = closure.reason;
  }

  for (const closure of legacyDates) {
    const ledgerRef = doc(db, 'slots', `${branchId}__${closure.dateKey}`);
    await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(ledgerRef);
      const ledger = readLedger(branchId, closure.dateKey, snapshot.exists() ? snapshot.data() : undefined, scheduleFromData(scheduleData as Partial<Schedule>));
      transaction.set(ledgerRef, {
        ...ledger,
        schemaVersion: 2,
        isClosed: true,
        closedReason: closure.reason,
        lastMutation: snapshot.exists() ? { kind: 'legacyClosureBackfill' } : null
      });
    });
  }

  await runTransaction(db, async transaction => {
    const latest = await transaction.get(scheduleRef);
    if (!latest.exists()) throw new Error('The branch schedule was removed during legacy closure indexing.');
    const current = latest.data().legacyClosedDateKeys && typeof latest.data().legacyClosedDateKeys === 'object'
      ? { ...latest.data().legacyClosedDateKeys as Record<string, string> }
      : {};
    transaction.update(scheduleRef, { legacyClosedDateKeys: { ...current, ...index } });
  });
  return legacyDates.length;
}

function splitException(value: string): [string, string] {
  const separator = value.indexOf('|');
  if (separator < 1 || separator === value.length - 1) throw new Error('A blocked interval must include a date and time.');
  return [value.slice(0, separator), value.slice(separator + 1)];
}

function readLedger(branchId: string, dateKey: string, data: Record<string, unknown> | undefined, schedule: Schedule) {
  const legacyBlocked = schedule.blockedSlots
    .filter(value => value.startsWith(`${dateKey}|`))
    .map(value => slotKeyOf(value.slice(dateKey.length + 1)));
  const legacyClosure = schedule.closedDates.find(item => item.dateKey === dateKey);
  const base = createReservationLedger(branchId, dateKey);
  return {
    ...base,
    ...(data ?? {}),
    branchId,
    dateKey,
    schemaVersion: 2,
    reservations: data?.reservations && typeof data.reservations === 'object' ? data.reservations as Record<string, string> : {},
    // On first touch, retain the old schedule exceptions as the safe fallback.
    blockedIntervals: data?.blockedIntervals && typeof data.blockedIntervals === 'object'
      ? data.blockedIntervals as Record<string, boolean>
      : Object.fromEntries(legacyBlocked.map(key => [key, true])),
    isClosed: typeof data?.isClosed === 'boolean' ? data.isClosed : Boolean(legacyClosure),
    closedReason: typeof data?.closedReason === 'string' ? data.closedReason : legacyClosure?.reason ?? null
  };
}

export async function fetchDateExceptions(branchId: string, dateKey: string): Promise<DateExceptionState> {
  const [schedule, ledgerSnapshot] = await Promise.all([
    fetchSchedule(branchId),
    getDoc(doc(db, 'slots', `${branchId}__${dateKey}`))
  ]);
  const ledger = readLedger(branchId, dateKey, ledgerSnapshot.exists() ? ledgerSnapshot.data() : undefined, schedule);
  const ledgerData = ledgerSnapshot.exists() ? ledgerSnapshot.data() : undefined;
  return {
    blockedIntervals: Object.entries(ledger.blockedIntervals).filter(([, blocked]) => blocked === true).map(([key]) => key),
    isClosed: ledger.isClosed,
    closedReason: ledger.closedReason ?? '',
    initialized: ledgerData?.schemaVersion === 2
      && ledgerData.blockedIntervals !== undefined
      && typeof ledgerData.isClosed === 'boolean'
  };
}

export async function fetchClosedDateLedgers(branchId: string): Promise<ClosedDate[]> {
  const snapshot = await getDocs(query(collection(db, 'slots'), where('branchId', '==', branchId), where('isClosed', '==', true)));
  return snapshot.docs.flatMap(item => {
    const data = item.data();
    return typeof data.dateKey === 'string' ? [{ dateKey: data.dateKey, reason: typeof data.closedReason === 'string' ? data.closedReason : '' }] : [];
  });
}

export async function fetchBranchDateExceptions(branchId: string): Promise<Pick<Schedule, 'blockedSlots' | 'closedDates'>> {
  const snapshot = await getDocs(query(collection(db, 'slots'), where('branchId', '==', branchId), where('schemaVersion', '==', 2)));
  const blockedSlots: string[] = [];
  const closedDates: ClosedDate[] = [];
  for (const item of snapshot.docs) {
    const data = item.data();
    if (typeof data.dateKey !== 'string') continue;
    if (data.blockedIntervals && typeof data.blockedIntervals === 'object') {
      for (const [key, blocked] of Object.entries(data.blockedIntervals as Record<string, unknown>)) {
        if (blocked !== true || !/^\d{4}$/.test(key)) continue;
        const hour = Number(key.slice(0, 2));
        const period = hour >= 12 ? 'PM' : 'AM';
        const hour12 = hour % 12 || 12;
        blockedSlots.push(`${data.dateKey}|${String(hour12).padStart(2, '0')}:00 ${period}`);
      }
    }
    if (data.isClosed === true) closedDates.push({ dateKey: data.dateKey, reason: typeof data.closedReason === 'string' ? data.closedReason : '' });
  }
  return { blockedSlots, closedDates };
}

export async function fetchBookedSlots(branchId: string, dateKey?: string): Promise<BookedSlot[]> {
  const constraints = [where('branchId', '==', branchId)];
  if (dateKey) constraints.push(where('dateKey', '==', dateKey));
  const snapshot = await getDocs(query(collection(db, 'slots'), ...constraints));
  return snapshot.docs.flatMap(item => {
    const data = item.data();
    // The new branch/date ledger uses a reservations map; these helpers remain
    // legacy-only until the booking callers are migrated in a later phase.
    if (typeof data.dateKey !== 'string' || typeof data.slotKey !== 'string' || typeof data.slot !== 'string') return [];
    return [{ dateKey: data.dateKey, slotKey: data.slotKey, slot: data.slot }];
  });
}

/** Reads active reservation keys from branch/date ledgers for safe schedule edits. */
export async function fetchReservedIntervals(branchId: string): Promise<ReservedInterval[]> {
  const snapshot = await getDocs(query(collection(db, 'slots'), where('branchId', '==', branchId), where('schemaVersion', '==', 2)));
  return snapshot.docs.flatMap(item => {
    const data = item.data();
    if (typeof data.dateKey !== 'string' || !data.reservations || typeof data.reservations !== 'object') return [];
    return Object.entries(data.reservations as Record<string, unknown>).flatMap(([reservationKey, owner]) => {
      const separator = reservationKey.lastIndexOf('__');
      const slotKey = separator >= 0 ? reservationKey.slice(separator + 2) : '';
      return typeof owner === 'string' && /^\d{4}$/.test(slotKey) ? [{ dateKey: data.dateKey as string, slotKey }] : [];
    });
  });
}

export function labelToMinutes(label: string) {
  const [time, period] = label.split(' ');
  const [hours, minutes] = time.split(':').map(Number);
  return ((hours % 12) + (period === 'PM' ? 12 : 0)) * 60 + minutes;
}

function minutesToLabel(total: number) {
  const hours24 = Math.floor(total / 60);
  const minutes = total % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${String(hours12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${period}`;
}

export function slotKeyOf(label: string) {
  const total = labelToMinutes(label);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}${String(total % 60).padStart(2, '0')}`;
}

export function slotLabels(schedule: Schedule) {
  if (!isValidOperatingWindow(schedule.open, schedule.close)) return [];
  const [openHour, openMinute] = schedule.open.split(':').map(Number);
  const [closeHour, closeMinute] = schedule.close.split(':').map(Number);
  const closeAt = closeHour * 60 + closeMinute;
  const labels: string[] = [];
  for (let time = openHour * 60 + openMinute; time + schedule.duration <= closeAt; time += schedule.duration) {
    labels.push(minutesToLabel(time));
  }
  return labels;
}

export async function fetchSchedule(branchId: string): Promise<Schedule> {
  const [snapshot, branchSnapshot] = await Promise.all([
    getDoc(doc(db, 'schedules', branchId)), getDoc(doc(db, 'branches', branchId))
  ]);
  if (!snapshot.exists()) return { ...displayDefaults };
  return scheduleFromData({ ...(snapshot.data() as Partial<Schedule>), unavailableSlots: branchSnapshot.data()?.unavailableSlots });
}

function slotLabelForTime(time: string) {
  const minutes = parseClockMinutes(time);
  if (minutes === null) return '';
  const hour24 = Math.floor(minutes / 60);
  const hour12 = hour24 % 12 || 12;
  return `${String(hour12).padStart(2, '0')}:00 ${hour24 >= 12 ? 'PM' : 'AM'}`;
}

/** Hourly booking starts, independent of the legacy schedule-management interval. */
export function hourlySlotLabels(schedule: Schedule, serviceDurationMinutes = 60) {
  return configuredHourlyBookingStartLabels(schedule.hoursConfigured === true, schedule.open, schedule.close, serviceDurationMinutes);
}

export async function fetchSlots(branchId: string, dateKey: string, serviceDurationMinutes = 60): Promise<Slot[]> {
  if (bookingDateError(dateKey)) return [];
  reservationIntervalCount(serviceDurationMinutes);
  const [schedule, taken, ledgerSnapshot] = await Promise.all([
    fetchSchedule(branchId),
    getDocs(query(collection(db, 'slots'), where('branchId', '==', branchId), where('dateKey', '==', dateKey))),
    getDoc(doc(db, 'slots', `${branchId}__${dateKey}`))
  ]);
  if (schedule.hoursConfigured !== true || !isOperatingDay(dateKey, schedule.operatingDays)) return [];
  const takenKeys = new Set(taken.docs.map(item => item.data().slotKey as string));
  const ledger = readLedger(branchId, dateKey, ledgerSnapshot.exists() ? ledgerSnapshot.data() : undefined, schedule);
  const ledgerHasExplicitState = ledgerSnapshot.exists() && typeof ledgerSnapshot.data().isClosed === 'boolean';
  const closed = ledgerHasExplicitState
    ? ledger.isClosed
    : schedule.closedDates.some(item => item.dateKey === dateKey) || ledger.isClosed;
  return hourlySlotLabels(schedule, serviceDurationMinutes).map(label => {
    const start = parseAppointmentStart(label);
    if (!start) return { label, state: 'unavailable' as const };
    const intervals = reservationIntervals(dateKey, start, serviceDurationMinutes);
    const booked = intervals.some(interval => takenKeys.has(slotKeyOf(slotLabelForTime(interval.time))));
    const blocked = intervals.some(interval => schedule.unavailableSlots.includes(slotKeyOf(slotLabelForTime(interval.time)))
      || schedule.blockedSlots.includes(`${dateKey}|${slotLabelForTime(interval.time)}`)
      || ledger.blockedIntervals[slotKeyOf(slotLabelForTime(interval.time))] === true);
    return {
    label,
    state: !closed && !booked && !blocked ? 'available' : 'unavailable'
  };
  });
}

/** Returns each hourly start with the actual doctors whose every interval is free. */
export async function fetchDoctorSlots(
  branchId: string,
  dateKey: string,
  serviceDurationMinutes: number,
  doctors: Doctor[],
  scheduleOverride?: Schedule
): Promise<DoctorBookableSlot[]> {
  if (bookingDateError(dateKey)) return [];
  reservationIntervalCount(serviceDurationMinutes);
  const [schedule, ledgerSnapshot, unavailableDateSnapshots] = await Promise.all([
    scheduleOverride ? Promise.resolve(scheduleOverride) : fetchSchedule(branchId),
    getDoc(doc(db, 'slots', `${branchId}__${dateKey}`)),
    Promise.all(doctors.map(doctor => getDoc(doctorUnavailableDateRef(doctor.id, branchId, dateKey))))
  ]);
  const unavailableDoctorIds = new Set(doctors.flatMap((doctor, index) => unavailableDateSnapshots[index].exists() ? [doctor.id] : []));
  if (!schedule.hoursConfigured || !isOperatingDay(dateKey, schedule.operatingDays)) return [];
  const data = ledgerSnapshot.exists() ? ledgerSnapshot.data() : undefined;
  const ledger = readLedger(branchId, dateKey, data, schedule);
  const ledgerHasExplicitState = typeof data?.isClosed === 'boolean';
  const closed = ledgerHasExplicitState
    ? ledger.isClosed
    : schedule.closedDates.some(item => item.dateKey === dateKey) || ledger.isClosed;
  return hourlySlotLabels(schedule, serviceDurationMinutes).map(label => {
    const start = parseAppointmentStart(label);
    if (!start || closed) return { label, state: 'unavailable', doctorIds: [] };
    const intervals = reservationIntervals(dateKey, start, serviceDurationMinutes);
    const intervalKeys = intervals.map(interval => slotKeyOf(slotLabelForTime(interval.time)));
    const blocked = intervals.some((interval, index) => schedule.unavailableSlots.includes(intervalKeys[index])
      || schedule.blockedSlots.includes(`${dateKey}|${slotLabelForTime(interval.time)}`)
      || ledger.blockedIntervals[intervalKeys[index]] === true);
    const availableDoctors = blocked ? [] : doctors.filter(doctor => !unavailableDoctorIds.has(doctor.id)
      && doctor.active
      && doctorCanCoverReservation(doctor, branchId, dateKey, start, serviceDurationMinutes)
      && intervals.every(interval => {
        const key = reservationLedgerKey(doctor.id, interval.time);
        return ledger.reservations[key] === undefined;
      }));
    return {
      label,
      state: availableDoctors.length ? 'available' : 'unavailable',
      doctorIds: availableDoctors.map(doctor => doctor.id)
    };
  });
}
