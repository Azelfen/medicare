import { FirebaseError } from 'firebase/app';
import { collection, deleteField, doc, FieldPath, getDoc, getDocs, query, runTransaction, serverTimestamp, Timestamp, where, writeBatch } from 'firebase/firestore';
import type { DocumentData } from 'firebase/firestore';
import { auth, db } from './firebase';
import { ApiError } from './api';
import { activityRecord, prepareActivityActor } from './ActivityRecording';
import {
  ReservationConflictError,
  createReservationLedger,
  legacyReservationKey,
  moveLedgerIntervals,
  releaseLedgerIntervals,
  reservationLedgerKey,
  reserveLedgerIntervals
} from './ReservationLedger';
import { fetchSchedule, fetchSlots, slotKeyOf } from './ScheduleStore';
import { fetchServiceAssignmentForBooking } from './ServiceStore';
import { doctorCanCoverReservation, doctorUnavailableDateRef, fetchDoctorsForBranch } from './doctorstorage';
import type { Doctor } from './doctorstorage';
import {
  bookingDateError,
  calendarDateKey,
  isHourlyStart,
  isAppointmentStartInFuture,
  isValidOperatingWindow,
  isOperatingDay,
  isReservationWithinOperatingHours,
  manilaDateKey,
  parseAppointmentStart,
  reservationIntervalCount,
  reservationIntervals
} from './ManilaTime';
import type { ClinicWeekday } from './ManilaTime';

export const MAX_PENDING = 2;

export type AppointmentStatus = 'Upcoming' | 'Completed' | 'Cancelled' | 'Requested';

export interface Appointment {
  reference: string;
  branchId: string;
  email: string;
  branchName: string;
  branchAddress: string;
  branchPhone: string;
  dateKey: string;
  slot: string;
  fullName: string;
  phone: string;
  reason: string;
  status: AppointmentStatus;
  createdAt: number;
  rescheduleReason: string;
  rescheduledFrom: string;
  /** Optional fields for appointments written by the new booking flow. */
  serviceId?: string;
  serviceName?: string;
  doctorId?: string | null;
  doctorName?: string;
  doctorPreference?: 'specific' | 'noPreference';
  preferredDoctorId?: string | null;
  pendingChangeId?: string;
  lastChangeId?: string;
  durationMinutes?: number;
  reservationIntervalKeys?: string[];
}

export type AppointmentReportRecord = Pick<Appointment, 'branchId' | 'branchName' | 'dateKey' | 'status'>;

export interface NewAppointment {
  branchId: string;
  dateKey: string;
  slot: string;
  fullName: string;
  email: string;
  phone: string;
  reason: string;
  /** Omitted by the current legacy screen, which behaves as a one-hour appointment. */
  durationMinutes?: number;
  serviceId?: string;
  doctorId?: string | null;
  rescheduleReference?: string;
  rescheduleReason?: string;
}

export interface PatientBookingRequest {
  branchId: string;
  serviceId: string;
  /** A doctor ID for a specific preference, or null for No Preference. */
  preferredDoctorId: string | null;
  dateKey: string;
  slot: string;
  fullName: string;
  email: string;
  phone: string;
  reason: string;
  rescheduleReference?: string;
  rescheduleReason?: string;
}

export interface AppointmentChange {
  id: string;
  kind: 'reschedule' | 'cancellation' | 'directReschedule';
  status: 'pending' | 'approved' | 'rejected' | 'completed';
  reason: string;
  createdAt: number;
  preferredDateKey?: string;
  preferredSlot?: string;
  preferredDoctorId?: string | null;
  actualDoctorId?: string;
  decisionNote?: string;
  decidedAt?: number;
  appointment?: Appointment;
}

function toAppointment(id: string, data: DocumentData): Appointment {
  return {
    reference: id,
    branchId: data.branchId,
    email: data.email,
    branchName: data.branchName,
    branchAddress: data.branchAddress,
    branchPhone: data.branchPhone,
    dateKey: data.dateKey,
    slot: data.slot,
    fullName: data.fullName,
    phone: data.phone,
    reason: data.reason ?? '',
    status: data.status,
    createdAt: typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : Date.now(),
    rescheduleReason: data.rescheduleReason ?? '',
    rescheduledFrom: data.rescheduledFrom ?? '',
    ...(typeof data.serviceId === 'string' ? { serviceId: data.serviceId } : {}),
    ...(typeof data.serviceName === 'string' ? { serviceName: data.serviceName } : {}),
    ...(typeof data.doctorId === 'string' || data.doctorId === null ? { doctorId: data.doctorId } : {}),
    ...(typeof data.doctorName === 'string' ? { doctorName: data.doctorName } : {}),
    ...(data.doctorPreference === 'specific' || data.doctorPreference === 'noPreference' ? { doctorPreference: data.doctorPreference } : {}),
    ...(typeof data.preferredDoctorId === 'string' || data.preferredDoctorId === null ? { preferredDoctorId: data.preferredDoctorId } : {}),
    ...(typeof data.pendingChangeId === 'string' ? { pendingChangeId: data.pendingChangeId } : {}),
    ...(typeof data.lastChangeId === 'string' ? { lastChangeId: data.lastChangeId } : {}),
    ...(Number.isInteger(data.durationMinutes) ? { durationMinutes: data.durationMinutes as number } : {}),
    ...(Array.isArray(data.reservationIntervalKeys) ? { reservationIntervalKeys: data.reservationIntervalKeys as string[] } : {}),
  };
}

function slotDocId(branchId: string, dateKey: string, slot: string) {
  return `${branchId}_${dateKey}_${slotKeyOf(slot)}`;
}

function ledgerDocId(branchId: string, dateKey: string) {
  return `${branchId}__${dateKey}`;
}

function ledgerFromSnapshot(branchId: string, dateKey: string, data: DocumentData | undefined, schedule: Awaited<ReturnType<typeof fetchSchedule>>) {
  const legacyBlocks = schedule.blockedSlots
    .filter(value => value.startsWith(`${dateKey}|`))
    .map(value => slotKeyOf(value.slice(dateKey.length + 1)));
  const legacyClosure = schedule.closedDates.find(value => value.dateKey === dateKey);
  const base = createReservationLedger(branchId, dateKey);
  return {
    ...base,
    reservations: data?.reservations && typeof data.reservations === 'object' ? { ...data.reservations } as Record<string, string> : {},
    blockedIntervals: data?.blockedIntervals && typeof data.blockedIntervals === 'object'
      ? { ...data.blockedIntervals } as Record<string, boolean>
      : Object.fromEntries(legacyBlocks.map(key => [key, true])),
    isClosed: typeof data?.isClosed === 'boolean' ? data.isClosed : Boolean(legacyClosure),
    closedReason: typeof data?.closedReason === 'string' ? data.closedReason : legacyClosure?.reason ?? null,
    lastMutation: data?.lastMutation && typeof data.lastMutation === 'object' ? data.lastMutation : null,
    ...(typeof data?.lastActivityId === 'string' ? { lastActivityId: data.lastActivityId } : {})
  };
}

function makeReference() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let index = 0; index < 6; index++) code += chars[Math.floor(Math.random() * chars.length)];
  return `WC-${manilaDateKey().slice(0, 4)}-${code}`;
}

function requireUser() {
  const user = auth.currentUser;
  if (!user) throw new ApiError('Please log in first.', 401);
  return user;
}

export async function fetchMyAppointments() {
  const user = requireUser();
  const snapshot = await getDocs(query(collection(db, 'appointments'), where('uid', '==', user.uid)));
  return snapshot.docs
    .map(item => toAppointment(item.id, item.data()))
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function fetchAdminAppointments(): Promise<Appointment[]> {
  const snapshot = await getDocs(collection(db, 'appointments'));
  return snapshot.docs
    .map(item => toAppointment(item.id, item.data()))
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt - a.createdAt);
}

/** Loads appointments only for the authenticated Staff member's assigned branch. */
export async function fetchStaffAppointments(branchId: string): Promise<Appointment[]> {
  if (!branchId) throw new ApiError('Your Staff account has no assigned branch.', 403);
  const snapshot = await getDocs(query(collection(db, 'appointments'), where('branchId', '==', branchId)));
  return snapshot.docs
    .map(item => toAppointment(item.id, item.data()))
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt - a.createdAt);
}

/**
 * Loads only the fields the Admin Reports screen uses. Firestore's web client
 * still transfers complete matching documents, so keep this query date-bounded
 * and discard patient snapshots immediately.
 */
export async function fetchAdminAppointmentReportRecords(dateFrom?: string, dateTo?: string): Promise<AppointmentReportRecord[]> {
  const constraints = [];
  if (dateFrom) constraints.push(where('dateKey', '>=', dateFrom));
  if (dateTo) constraints.push(where('dateKey', '<=', dateTo));
  const snapshot = await getDocs(query(collection(db, 'appointments'), ...constraints));
  return snapshot.docs.flatMap(item => {
    const data = item.data();
    if (typeof data.branchId !== 'string' || typeof data.dateKey !== 'string'
      || !['Requested', 'Upcoming', 'Completed', 'Cancelled'].includes(data.status)) return [];
    return [{
      branchId: data.branchId,
      branchName: typeof data.branchName === 'string' ? data.branchName : data.branchId,
      dateKey: data.dateKey,
      status: data.status as AppointmentStatus
    }];
  });
}

export function allowedStaffAppointmentTransitions(status: AppointmentStatus): AppointmentStatus[] {
  if (status === 'Requested') return ['Upcoming', 'Cancelled'];
  if (status === 'Upcoming') return ['Completed', 'Cancelled'];
  return [];
}

export async function fetchAppointment(reference: string) {
  const user = requireUser();
  const snapshot = await getDoc(doc(db, 'appointments', reference));
  if (!snapshot.exists() || snapshot.data().uid !== user.uid) throw new ApiError('Appointment not found.', 404);
  return toAppointment(snapshot.id, snapshot.data());
}

export async function countPending() {
  const user = requireUser();
  const snapshot = await getDocs(query(collection(db, 'appointments'), where('uid', '==', user.uid), where('status', '==', 'Requested')));
  const today = manilaDateKey();
  return snapshot.docs.filter(item => (item.data().dateKey as string) >= today).length;
}

export async function createAppointment(request: NewAppointment) {
  const user = requireUser();

  const dateError = bookingDateError(request.dateKey);
  if (dateError) throw new ApiError(dateError, 400);
  const start = parseAppointmentStart(request.slot);
  if (!start || !isHourlyStart(start)) {
    throw new ApiError('Appointment start times must be on the hourly schedule.', 400);
  }
  const durationMinutes = request.durationMinutes ?? 60;
  try {
    reservationIntervalCount(durationMinutes);
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : 'Service duration is invalid.', 400);
  }
  // The current screen still writes one legacy slot document. Do not let it
  // accept a longer service until the later ledger migration can reserve both hours.
  if (durationMinutes > 60) {
    throw new ApiError('Services over 60 minutes will be bookable after the multi-interval reservation rollout.', 400);
  }

  const branchSnapshot = await getDoc(doc(db, 'branches', request.branchId));
  if (!branchSnapshot.exists() || branchSnapshot.data().active !== true) {
    throw new ApiError('This branch is not available for booking.', 400);
  }
  const branch = branchSnapshot.data();

  const schedule = await fetchSchedule(request.branchId);
  if (!schedule.hoursConfigured) {
    throw new ApiError('This branch has no explicitly configured operating hours and cannot accept bookings yet.', 400);
  }
  if (!isReservationWithinOperatingHours(start, durationMinutes, schedule.open, schedule.close)) {
    throw new ApiError('The selected service does not fit within this branch’s configured operating hours.', 400);
  }

  const phone = request.phone.replace(/\D/g, '');
  if (phone.length < 10 || phone.length > 11) throw new ApiError('Contact number must be 10 to 11 digits.', 400);

  if (request.rescheduleReference && !request.rescheduleReason?.trim()) {
  throw new ApiError('Please tell us why you are rescheduling.', 400);
  }
  if (request.serviceId || request.doctorId !== undefined) {
    throw new ApiError('Service and doctor-specific booking will be enabled with the new reservation flow.', 400);
  }

  const slots = await fetchSlots(request.branchId, request.dateKey, durationMinutes);
  if (!slots.some(item => item.label === request.slot && item.state === 'available')) {
    throw new ApiError('That time slot is no longer available. Please choose another.', 409);
  }

  const slotId = slotDocId(request.branchId, request.dateKey, request.slot);
  let previous: Appointment | null = null;
  if (request.rescheduleReference) {
    const previousSnapshot = await getDoc(doc(db, 'appointments', request.rescheduleReference));
          if (previousSnapshot.exists() && previousSnapshot.data().uid === user.uid && ['Requested', 'Upcoming'].includes(previousSnapshot.data().status)) {
      previous = toAppointment(previousSnapshot.id, previousSnapshot.data());
    }
  }
  if (previous && slotDocId(previous.branchId, previous.dateKey, previous.slot) === slotId) {
    throw new ApiError('Choose a different date or time to reschedule this appointment.', 400);
  }

  const waiting = await countPending();
  const replacing = previous && previous.status === 'Requested' ? 1 : 0;
  if (waiting - replacing >= MAX_PENDING) {
    throw new ApiError(`You already have ${MAX_PENDING} appointment requests waiting for approval. You can book again once the clinic approves one.`, 429);
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const reference = makeReference();
    try {
      const appointmentRef = doc(db, 'appointments', reference);
      const slotRef = doc(db, 'slots', slotId);
      const newLedgerRef = doc(db, 'slots', ledgerDocId(request.branchId, request.dateKey));
      const previousAppointmentRef = previous ? doc(db, 'appointments', previous.reference) : null;
      const previousKey = previous?.reservationIntervalKeys?.[0];
      const previousLedgerRef = previous && previousKey
        ? doc(db, 'slots', ledgerDocId(previous.branchId, previous.dateKey))
        : null;
      const reservationKey = legacyReservationKey(start);

      await runTransaction(db, async transaction => {
        const snapshots = await Promise.all([
          transaction.get(newLedgerRef),
          previousAppointmentRef ? transaction.get(previousAppointmentRef) : Promise.resolve(null),
        ]);
        const [newLedgerSnapshot, previousSnapshot] = snapshots;
        const scheduleForLedger = schedule;
        const newLedger = ledgerFromSnapshot(request.branchId, request.dateKey, newLedgerSnapshot.exists() ? newLedgerSnapshot.data() : undefined, scheduleForLedger);
        if (newLedger.isClosed || newLedger.blockedIntervals[slotKeyOf(start)] === true) throw new Error('That date or time has just been blocked. Please choose another.');

        if (previous) {
          if (!previousSnapshot?.exists() || previousSnapshot.data().uid !== user.uid || !['Requested', 'Upcoming'].includes(previousSnapshot.data().status)) {
            throw new Error('This appointment can no longer be rescheduled. Refresh your appointments and try again.');
          }
        }
        const owner = newLedger.reservations[reservationKey];
        if (owner && owner !== previous?.reference) throw new Error('That time was just reserved. Please choose another.');

        const updatedReservations = { ...newLedger.reservations };
        let mutation: { kind: 'reserve' | 'move'; key: string; reference: string; previousKey?: string; previousReference?: string };
        const sameLedger = previousLedgerRef?.path === newLedgerRef.path && previous !== null;
        if (sameLedger && previous && previousKey) {
          delete updatedReservations[previousKey];
          updatedReservations[reservationKey] = reference;
          mutation = { kind: 'move', key: reservationKey, reference, previousKey, previousReference: previous.reference };
        } else {
          updatedReservations[reservationKey] = reference;
          mutation = { kind: 'reserve', key: reservationKey, reference };
        }

        const nextAppointment = {
          reference,
          uid: user.uid,
          branchId: request.branchId,
          branchName: branch.name as string,
          branchAddress: branch.address as string,
          branchPhone: branch.phone as string,
          dateKey: request.dateKey,
          slot: request.slot,
          slotKey: slotKeyOf(request.slot),
          fullName: request.fullName.trim(),
          email: request.email.trim(),
          phone,
          reason: request.reason.trim(),
          status: 'Requested',
          durationMinutes: 60,
          reservationIntervalKeys: [reservationKey],
          createdAt: serverTimestamp(),
          ...(previous ? { rescheduleReason: (request.rescheduleReason ?? '').trim(), rescheduledFrom: previous.reference } : {})
        };

        if (previous) {
          transaction.update(previousAppointmentRef!, { status: 'Cancelled' });
          transaction.delete(doc(db, 'slots', slotDocId(previous.branchId, previous.dateKey, previous.slot)));
        }
        transaction.set(appointmentRef, nextAppointment);
        transaction.set(slotRef, {
          branchId: request.branchId,
          dateKey: request.dateKey,
          slotKey: slotKeyOf(request.slot),
          slot: request.slot,
          reference
        });
        if (sameLedger) {
          transaction.set(newLedgerRef, { ...newLedger, reservations: updatedReservations, lastMutation: mutation });
        } else {
          if (previous && previousKey && previousLedgerRef) {
            transaction.update(
              previousLedgerRef,
              new FieldPath('reservations', previousKey), deleteField(),
              'lastMutation', { kind: 'release', key: previousKey, reference: previous.reference },
            );
          }
          transaction.set(newLedgerRef, { ...newLedger, reservations: updatedReservations, lastMutation: mutation });
        }
      });
      return {
        reference,
        branchId: request.branchId,
        email: request.email.trim(),
        branchName: branch.name as string,
        branchAddress: branch.address as string,
        branchPhone: branch.phone as string,
        dateKey: request.dateKey,
        slot: request.slot,
        fullName: request.fullName.trim(),
        phone,
        reason: request.reason.trim(),
        status: 'Requested',
        createdAt: Date.now()
      } as Appointment;
    } catch (error) {
      if (error instanceof FirebaseError && error.code === 'permission-denied') {
        const taken = await getDoc(doc(db, 'slots', slotId));
        if (taken.exists()) throw new ApiError('That time slot was just taken. Please choose another.', 409);
        throw new ApiError('Booking was denied by Firestore Rules. Refresh availability and contact the clinic if the issue continues.', 403);
      }
      if (error instanceof Error && /just taken|blocked|reservation|no longer|schedule changed|reference already exists/i.test(error.message)) {
        throw new ApiError(error.message, 409);
      }
      throw new ApiError('Booking failed. Please check your connection and try again.', 500);
    }
  }

  throw new ApiError('Booking failed. Please try again.', 500);
}

function patientScheduleFromData(data: DocumentData | undefined, branchData?: DocumentData) {
  const schedule = {
    open: typeof data?.open === 'string' ? data.open : '',
    close: typeof data?.close === 'string' ? data.close : '',
    duration: data?.duration === 30 ? 30 as const : 60 as const,
    operatingDays: Array.isArray(data?.operatingDays)
      ? data.operatingDays.filter((day): day is ClinicWeekday =>
        ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].includes(day))
      : [],
    blockedSlots: Array.isArray(data?.blockedSlots) ? data.blockedSlots as string[] : [],
    unavailableSlots: Array.isArray(branchData?.unavailableSlots) ? branchData.unavailableSlots as string[] : [],
    closedDates: Array.isArray(data?.closedDates) ? data.closedDates as { dateKey: string; reason: string }[] : [],
    hoursConfigured: false
  };
  return { ...schedule, hoursConfigured: isValidOperatingWindow(schedule.open, schedule.close) && schedule.operatingDays.length > 0 };
}

function displaySlot(time: string): string {
  const [hourText, minuteText] = time.split(':');
  const hour = Number(hourText);
  return `${String(hour % 12 || 12).padStart(2, '0')}:${minuteText} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function legacyDateIsBlocked(scheduleData: DocumentData, dateKey: string): boolean {
  if (scheduleData.legacyClosedDateKeys && typeof scheduleData.legacyClosedDateKeys === 'object') {
    return dateKey in scheduleData.legacyClosedDateKeys;
  }
  return Array.isArray(scheduleData.closedDates) && scheduleData.closedDates.length > 0;
}

async function eligibleBookingDoctors(request: PatientBookingRequest, assignment: Awaited<ReturnType<typeof fetchServiceAssignmentForBooking>>): Promise<Doctor[]> {
  if (!assignment?.enabled) throw new ApiError('This service is not available at the selected branch.', 409);
  const doctors = await fetchDoctorsForBranch(request.branchId);
  const eligible = doctors.filter(doctor => doctor.active && doctor.branchId === request.branchId);
  if (request.preferredDoctorId) {
    const selected = eligible.find(doctor => doctor.id === request.preferredDoctorId);
    if (!selected) throw new ApiError('The selected doctor is not assigned to this branch or is inactive.', 409);
    return [selected];
  }
  return eligible;
}

/** Creates or directly reschedules a Requested appointment with doctor-specific ledger reservations. */
export async function createPatientBooking(request: PatientBookingRequest): Promise<Appointment> {
  const user = requireUser();
  const dateError = bookingDateError(request.dateKey);
  if (dateError) throw new ApiError(dateError, 400);
  const start = parseAppointmentStart(request.slot);
  if (!start || !isHourlyStart(start)) throw new ApiError('Choose an hourly appointment start time.', 400);
  const phone = request.phone.replace(/\D/g, '');
  if (phone.length < 10 || phone.length > 11) throw new ApiError('Contact number must be 10 to 11 digits.', 400);
  if (!request.fullName.trim() || !request.email.trim()) throw new ApiError('Patient name and email are required.', 400);
  const serviceAssignment = await fetchServiceAssignmentForBooking(request.serviceId, request.branchId);
  if (!serviceAssignment?.enabled) throw new ApiError('This service is not available at the selected branch.', 409);
  const branchRef = doc(db, 'branches', request.branchId);
  const scheduleRef = doc(db, 'schedules', request.branchId);
  const serviceRef = doc(db, 'services', request.serviceId);
  const assignmentRef = doc(db, 'services', request.serviceId,
    serviceAssignment.source === 'branches' ? 'branches' : 'branchAssignments', request.branchId);
  const ledgerRef = doc(db, 'slots', ledgerDocId(request.branchId, request.dateKey));
  const previousRef = request.rescheduleReference ? doc(db, 'appointments', request.rescheduleReference) : null;
  let previousInitial: DocumentData | null = null;
  let previousLedgerRef: ReturnType<typeof doc> | null = null;
  if (previousRef) {
    const previousSnapshot = await getDoc(previousRef);
    if (!previousSnapshot.exists() || previousSnapshot.data().uid !== user.uid) throw new ApiError('Appointment not found.', 404);
    previousInitial = previousSnapshot.data();
    if (previousInitial.status !== 'Requested' || !previousInitial.serviceId || !previousInitial.doctorId) {
      throw new ApiError('Only a Requested appointment booked with the current service system can be directly rescheduled.', 409);
    }
    if (previousInitial.branchId !== request.branchId || previousInitial.serviceId !== request.serviceId) {
      throw new ApiError('Direct rescheduling must keep the same branch and service. Contact the clinic for other changes.', 400);
    }
    previousLedgerRef = doc(db, 'slots', ledgerDocId(previousInitial.branchId as string, previousInitial.dateKey as string));
  } else {
    const pending = await countPending();
    if (pending >= MAX_PENDING) throw new ApiError(`You already have ${MAX_PENDING} appointment requests waiting for approval.`, 429);
  }

  const candidates = await eligibleBookingDoctors(request, serviceAssignment);
  const doctorsWhoCanWork = candidates.filter(doctor => doctorCanCoverReservation(doctor, request.branchId, request.dateKey, start, 60));
  if (doctorsWhoCanWork.length === 0) {
    throw new ApiError(request.preferredDoctorId
      ? 'The selected doctor has no configured availability for this date and time.'
      : 'No active doctor at this branch has configured availability for this date and time.', 409);
  }

  for (const candidate of doctorsWhoCanWork) {
    const appointmentRef = previousRef ?? doc(collection(db, 'appointments'));
    const changeRef = previousRef ? doc(collection(db, 'appointments', appointmentRef.id, 'changes')) : null;
    const doctorRef = doc(db, 'doctors', candidate.id);
    const unavailableDateRef = doctorUnavailableDateRef(candidate.id, request.branchId, request.dateKey);
    try {
      const [branchSnapshot, scheduleSnapshot, serviceSnapshot, doctorSnapshot, unavailableDateSnapshot] = await Promise.all([
        getDoc(branchRef), getDoc(scheduleRef), getDoc(serviceRef), getDoc(doctorRef), getDoc(unavailableDateRef),
      ]);
      if (!branchSnapshot.exists() || !scheduleSnapshot.exists() || !serviceSnapshot.exists()
        || !doctorSnapshot.exists()) {
        throw new Error('Branch scheduling information changed or is incomplete. Refresh and try again.');
      }
      if (unavailableDateSnapshot.exists()) throw new Error('The selected doctor is unavailable on this date. Choose another doctor or date.');

      // These records are preflighted before the transaction to avoid spending
      // the Firestore Rules expression budget on transaction reads. The final
      // appointment and ledger rules revalidate current branch, service,
      // doctor, closure, and availability data atomically at commit.
      const result = await runTransaction(db, async transaction => {
        const [ledgerSnapshot, currentAppointment, oldLedgerSnapshot, assignmentSnapshot] = await Promise.all([
          transaction.get(ledgerRef),
          previousRef ? transaction.get(previousRef) : Promise.resolve(null),
          previousLedgerRef && previousLedgerRef.path !== ledgerRef.path ? transaction.get(previousLedgerRef) : Promise.resolve(null),
          transaction.get(assignmentRef),
        ]);
        if (!branchSnapshot.exists() || branchSnapshot.data().active !== true) throw new Error('This branch is not accepting bookings.');
        if (!scheduleSnapshot.exists()) throw new Error('This branch has no explicitly configured operating hours.');
        const scheduleData = scheduleSnapshot.data();
        const schedule = patientScheduleFromData(scheduleData, branchSnapshot.data());
        if (!schedule.hoursConfigured) throw new Error('This branch has no explicitly configured operating hours.');
        if (!isOperatingDay(request.dateKey, schedule.operatingDays)) throw new Error('This branch is regularly closed on the selected day. Choose another date.');
        if (legacyDateIsBlocked(scheduleData, request.dateKey)) throw new Error('This branch has legacy closure data that must be reviewed before online booking can resume.');
        if (!serviceSnapshot.exists() || serviceSnapshot.data().active !== true) throw new Error('This service is no longer available.');
        const durationMinutes = Number(serviceSnapshot.data().durationMinutes);
        reservationIntervalCount(durationMinutes);
        if (!isReservationWithinOperatingHours(start, durationMinutes, schedule.open, schedule.close)) {
          throw new Error('This service does not fit within the branch operating hours.');
        }
        const assignmentData = assignmentSnapshot.exists() ? assignmentSnapshot.data() : null;
        if (!assignmentData || assignmentData.branchId !== request.branchId || assignmentData.enabled !== true
          || (serviceAssignment.source !== 'branches' && assignmentData.serviceActive !== true)) {
          throw new Error('This service or doctor is no longer available at the selected branch.');
        }
        if (!doctorSnapshot.exists()) throw new Error('The selected doctor is no longer available.');
        const doctorData = doctorSnapshot.data();
        if (unavailableDateSnapshot.exists()) throw new Error('The selected doctor is unavailable on this date. Choose another doctor or date.');
        if (!doctorCanCoverReservation({ ...candidate, ...doctorData, id: candidate.id, availabilityWindows: doctorData.availabilityWindows }, request.branchId, request.dateKey, start, durationMinutes)) {
          throw new Error('The selected doctor is not available for the full service duration.');
        }
        if (previousRef && (!currentAppointment?.exists() || currentAppointment.data().uid !== user.uid
          || currentAppointment.data().status !== 'Requested' || currentAppointment.data().pendingChangeId)) {
          throw new Error('This appointment can no longer be directly rescheduled. Refresh and try again.');
        }

        const ledger = ledgerFromSnapshot(request.branchId, request.dateKey, ledgerSnapshot.exists() ? ledgerSnapshot.data() : undefined, schedule);
        if (ledger.isClosed) throw new Error('This date is closed. Choose another date.');
        const intervals = reservationIntervals(request.dateKey, start, durationMinutes);
        if (intervals.some(interval => schedule.unavailableSlots.includes(slotKeyOf(displaySlot(interval.time)))
          || schedule.blockedSlots.includes(`${request.dateKey}|${displaySlot(interval.time)}`)
          || ledger.blockedIntervals[slotKeyOf(displaySlot(interval.time))] === true)) {
          throw new Error('This service overlaps a blocked time. Choose another time.');
        }

        const reference = appointmentRef.id;
        let nextLedger = ledger;
        let mutation: Record<string, unknown>;
        if (previousRef && previousInitial && previousLedgerRef) {
          const oldDoctorId = previousInitial.doctorId as string;
          const oldDuration = Number(previousInitial.durationMinutes);
          if (!Array.isArray(previousInitial.reservationIntervalKeys) || !Number.isInteger(oldDuration)) {
            throw new Error('The current reservation cannot be verified. Contact the clinic before rescheduling.');
          }
          if (previousLedgerRef.path === ledgerRef.path) {
            nextLedger = moveLedgerIntervals(ledger, reference, {
              doctorId: oldDoctorId, start: previousInitial.startTime as string, durationMinutes: oldDuration
            }, { doctorId: candidate.id, start, durationMinutes });
            const nextKeys = intervals.map(interval => reservationLedgerKey(candidate.id, interval.time));
            mutation = { kind: 'move', key: nextKeys[0], keys: nextKeys, reference,
              previousKey: previousInitial.reservationIntervalKeys[0], previousKeys: previousInitial.reservationIntervalKeys };
          } else {
            nextLedger = reserveLedgerIntervals(ledger, candidate.id, start, durationMinutes, reference);
            const nextKeys = intervals.map(interval => reservationLedgerKey(candidate.id, interval.time));
            mutation = { kind: 'moveReserve', key: nextKeys[0], keys: nextKeys, reference };
          }
        } else {
          nextLedger = reserveLedgerIntervals(ledger, candidate.id, start, durationMinutes, reference);
          const nextKeys = intervals.map(interval => reservationLedgerKey(candidate.id, interval.time));
          mutation = { kind: 'reserve', key: nextKeys[0], keys: nextKeys, reference };
        }

        if (previousRef && previousInitial && previousLedgerRef && previousLedgerRef.path !== ledgerRef.path) {
          const oldSchedule = patientScheduleFromData(scheduleSnapshot.data(), branchSnapshot.data());
          if (!oldLedgerSnapshot?.exists()) throw new Error('The current reservation ledger cannot be verified.');
          const oldLedger = ledgerFromSnapshot(previousInitial.branchId as string, previousInitial.dateKey as string, oldLedgerSnapshot.data(), oldSchedule);
          const releasedOld = releaseLedgerIntervals(oldLedger, previousInitial.doctorId as string,
            previousInitial.startTime as string, Number(previousInitial.durationMinutes), reference);
          transaction.set(previousLedgerRef, { ...releasedOld, lastMutation: {
            kind: 'moveRelease', key: previousInitial.reservationIntervalKeys[0], keys: previousInitial.reservationIntervalKeys, reference
          } });
        }

        const assignedPreference = request.preferredDoctorId ? 'specific' : 'noPreference';
        const slotLabel = displaySlot(start);
        const appointmentData = {
          reference,
          uid: user.uid,
          branchId: request.branchId,
          branchName: branchSnapshot.data().name,
          branchAddress: branchSnapshot.data().address,
          branchPhone: branchSnapshot.data().phone,
          dateKey: request.dateKey,
          slot: slotLabel,
          startTime: start,
          startHour: Number(start.slice(0, 2)),
          appointmentDate: Timestamp.fromDate(new Date(`${request.dateKey}T00:00:00+08:00`)),
          appointmentAt: Timestamp.fromDate(new Date(`${request.dateKey}T${start}:00+08:00`)),
          slotKey: slotKeyOf(slotLabel),
          fullName: request.fullName.trim(),
          email: request.email.trim(),
          phone,
          reason: request.reason.trim(),
          status: 'Requested',
          serviceId: request.serviceId,
          serviceName: serviceSnapshot.data().name,
          durationMinutes,
          doctorId: candidate.id,
          doctorName: doctorData.name,
          doctorPreference: assignedPreference,
          preferredDoctorId: request.preferredDoctorId,
          reservationIntervalKeys: intervals.map(interval => reservationLedgerKey(candidate.id, interval.time)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };
        if (previousRef) {
          const currentData = currentAppointment!.data()!;
          transaction.update(appointmentRef, {
            branchName: appointmentData.branchName,
            branchAddress: appointmentData.branchAddress,
            branchPhone: appointmentData.branchPhone,
            dateKey: appointmentData.dateKey,
            slot: appointmentData.slot,
            startTime: appointmentData.startTime,
            startHour: appointmentData.startHour,
            appointmentDate: appointmentData.appointmentDate,
            appointmentAt: appointmentData.appointmentAt,
            slotKey: appointmentData.slotKey,
            doctorId: appointmentData.doctorId,
            doctorName: appointmentData.doctorName,
            doctorPreference: appointmentData.doctorPreference,
            preferredDoctorId: appointmentData.preferredDoctorId,
            reservationIntervalKeys: appointmentData.reservationIntervalKeys,
            rescheduleReason: request.rescheduleReason?.trim() ?? '',
            lastChangeId: changeRef!.id,
            updatedAt: serverTimestamp()
          });
          transaction.set(changeRef!, {
            kind: 'directReschedule', status: 'completed', reason: request.rescheduleReason?.trim() ?? '',
            previousDateKey: currentData.dateKey, previousSlot: currentData.slot,
            previousDoctorId: currentData.doctorId,
            nextDateKey: request.dateKey, nextSlot: slotLabel, actualDoctorId: candidate.id,
            createdAt: serverTimestamp()
          });
        } else {
          transaction.set(appointmentRef, appointmentData);
        }
        transaction.set(ledgerRef, { ...nextLedger, lastMutation: mutation });
          return { ...appointmentData, createdAt: Date.now(), reference, rescheduleReason: '', rescheduledFrom: '' } as Appointment;
      });
      return result;
    } catch (error) {
      if (!(error instanceof Error) || !/reserved|reservation|overlap|unavailable|no longer available/i.test(error.message)) {
        if (error instanceof FirebaseError && error.code === 'permission-denied') {
          throw new ApiError('Booking was denied by Firestore Rules. Refresh your availability and try again.', 403);
        }
        if (error instanceof Error && /closed|operating hours|configured|duration|service|appointment can no longer|current reservation/i.test(error.message)) {
          throw new ApiError(error.message, 409);
        }
        throw error;
      }
      if (request.preferredDoctorId) throw new ApiError(error.message, 409);
    }
  }
  throw new ApiError(request.preferredDoctorId
    ? 'The selected doctor was just reserved. Choose another time.'
    : 'All qualified doctors became unavailable while booking. Choose another time.', 409);
}

/** Creates an Upcoming appointment request without reserving its proposed time. */
export async function requestAppointmentChange(
  reference: string,
  request: { kind: 'reschedule'; reason: string; dateKey: string; slot: string; preferredDoctorId: string | null }
    | { kind: 'cancellation'; reason: string }
): Promise<string> {
  const user = requireUser();
  if (!request.reason.trim()) throw new ApiError('A reason is required for this request.', 400);
  if (request.kind === 'reschedule') {
    const dateError = bookingDateError(request.dateKey);
    if (dateError) throw new ApiError(dateError, 400);
    if (!parseAppointmentStart(request.slot) || !isHourlyStart(request.slot)) throw new ApiError('Choose an hourly appointment time.', 400);
  }
  const appointmentRef = doc(db, 'appointments', reference);
  const changeRef = doc(collection(db, 'appointments', reference, 'changes'));
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(appointmentRef);
    if (!snapshot.exists() || snapshot.data().uid !== user.uid) throw new ApiError('Appointment not found.', 404);
    const data = snapshot.data();
    if (data.status !== 'Upcoming') throw new ApiError('Only Upcoming appointments can receive change requests.', 409);
    if (data.pendingChangeId) throw new ApiError('A change request is already pending for this appointment.', 409);
    if (request.kind === 'reschedule' && !data.serviceId) {
      throw new ApiError('This historical appointment uses the previous booking format and cannot be rescheduled online.', 409);
    }
    const changeData = request.kind === 'reschedule'
      ? { kind: 'reschedule', status: 'pending', branchId: data.branchId, reason: request.reason.trim(), preferredDateKey: request.dateKey,
        preferredSlot: displaySlot(parseAppointmentStart(request.slot)!), preferredDoctorId: request.preferredDoctorId, createdAt: serverTimestamp() }
      : { kind: 'cancellation', status: 'pending', branchId: data.branchId, reason: request.reason.trim(), createdAt: serverTimestamp() };
    transaction.set(changeRef, changeData);
    transaction.update(appointmentRef, { pendingChangeId: changeRef.id, updatedAt: serverTimestamp() });
  });
  return changeRef.id;
}

export async function fetchAppointmentChanges(reference: string): Promise<AppointmentChange[]> {
  const user = requireUser();
  const appointmentSnapshot = await getDoc(doc(db, 'appointments', reference));
  if (!appointmentSnapshot.exists() || appointmentSnapshot.data().uid !== user.uid) throw new ApiError('Appointment not found.', 404);
  const snapshot = await getDocs(collection(db, 'appointments', reference, 'changes'));
  return snapshot.docs.map(item => ({
    id: item.id,
    kind: item.data().kind,
    status: item.data().status,
    reason: typeof item.data().reason === 'string' ? item.data().reason : '',
    createdAt: typeof item.data().createdAt?.toMillis === 'function' ? item.data().createdAt.toMillis() : Date.now(),
    ...(typeof item.data().preferredDateKey === 'string' ? { preferredDateKey: item.data().preferredDateKey } : {}),
    ...(typeof item.data().preferredSlot === 'string' ? { preferredSlot: item.data().preferredSlot } : {}),
    ...(typeof item.data().preferredDoctorId === 'string' || item.data().preferredDoctorId === null ? { preferredDoctorId: item.data().preferredDoctorId } : {}),
    ...(typeof item.data().actualDoctorId === 'string' ? { actualDoctorId: item.data().actualDoctorId } : {}),
    ...(typeof item.data().decisionNote === 'string' ? { decisionNote: item.data().decisionNote } : {}),
    ...(typeof item.data().decidedAt?.toMillis === 'function' ? { decidedAt: item.data().decidedAt.toMillis() } : {})
  } as AppointmentChange)).sort((left, right) => left.createdAt - right.createdAt);
}

/** Reads only pending change documents referenced by this Staff member's branch appointments. */
export async function fetchStaffPendingAppointmentChanges(branchId: string): Promise<AppointmentChange[]> {
  if (!branchId.trim()) throw new ApiError('Your Staff account has no assigned branch.', 403);
  const appointments = await fetchStaffAppointments(branchId);
  const pendingAppointments = appointments.filter(item => item.pendingChangeId && item.status === 'Upcoming');
  const changes = await Promise.all(pendingAppointments.map(async appointment => {
    const snapshot = await getDoc(doc(db, 'appointments', appointment.reference, 'changes', appointment.pendingChangeId!));
    if (!snapshot.exists()) return null;
    const data = snapshot.data();
    if (data.status !== 'pending' || !['cancellation', 'reschedule'].includes(data.kind)) return null;
    return {
      id: snapshot.id,
      kind: data.kind,
      status: data.status,
      reason: typeof data.reason === 'string' ? data.reason : '',
      createdAt: typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : Date.now(),
      ...(typeof data.preferredDateKey === 'string' ? { preferredDateKey: data.preferredDateKey } : {}),
      ...(typeof data.preferredSlot === 'string' ? { preferredSlot: data.preferredSlot } : {}),
      ...(typeof data.preferredDoctorId === 'string' || data.preferredDoctorId === null ? { preferredDoctorId: data.preferredDoctorId } : {}),
      appointment
    } as AppointmentChange;
  }));
  return changes.filter((change): change is AppointmentChange => change !== null)
    .sort((left, right) => left.createdAt - right.createdAt);
}

/** Applies a Staff decision and the appointment/doctor-ledger mutation atomically. */
export async function decideStaffAppointmentChange(
  reference: string,
  changeId: string,
  branchId: string,
  decision: 'approve' | 'reject',
  decisionNote = ''
): Promise<void> {
  if (!branchId.trim() || !reference.trim() || !changeId.trim()) throw new ApiError('A branch, appointment, and request are required.', 400);
  if (decisionNote.trim().length > 500) throw new ApiError('Decision notes must be 500 characters or fewer.', 400);
  const actor = await prepareActivityActor('staff', branchId);

  const appointmentRef = doc(db, 'appointments', reference);
  const changeRef = doc(db, 'appointments', reference, 'changes', changeId);
  const activityRef = doc(collection(db, 'activityLogs'));

  const initial = await getDoc(appointmentRef);
  if (!initial.exists() || initial.data().branchId !== branchId) throw new ApiError('Appointment not found in your assigned branch.', 404);
  const initialData = initial.data();
  const pendingId = initialData.pendingChangeId;
  if (initialData.status !== 'Upcoming' || pendingId !== changeId) throw new ApiError('This request is no longer pending. Refresh the appointment.', 409);
  const changeData = (await getDoc(changeRef)).data();
  if (!changeData || changeData.status !== 'pending' || !['cancellation', 'reschedule'].includes(changeData.kind)) {
    throw new ApiError('This request has already been decided or is invalid.', 409);
  }

  const decideWithoutMove = async (kind: 'cancellation' | 'reschedule') => runTransaction(db, async transaction => {
    const [appointmentSnapshot, changeSnapshot] = await Promise.all([
      transaction.get(appointmentRef), transaction.get(changeRef)
    ]);
    if (!appointmentSnapshot.exists() || !changeSnapshot.exists()) throw new ApiError('The request no longer exists.', 404);
    const before = appointmentSnapshot.data();
    const change = changeSnapshot.data();
    if (before.branchId !== branchId || before.status !== 'Upcoming' || before.pendingChangeId !== changeId
      || change.status !== 'pending' || change.kind !== kind) {
      throw new ApiError('This request is no longer pending. Refresh the appointment.', 409);
    }

    if (decision === 'approve' && kind === 'cancellation') {
      const keys = Array.isArray(before.reservationIntervalKeys) ? before.reservationIntervalKeys as string[] : [];
      if (!keys.length || keys.length > 2 || typeof before.doctorId !== 'string' || typeof before.startTime !== 'string') {
        throw new ApiError('The appointment reservation cannot be verified. Contact an administrator.', 409);
      }
      const ledgerRef = doc(db, 'slots', ledgerDocId(branchId, before.dateKey as string));
      const ledgerSnapshot = await transaction.get(ledgerRef);
      if (!ledgerSnapshot.exists()) throw new ApiError('The appointment reservation ledger could not be verified.', 409);
      const duration = Number(before.durationMinutes);
      const expectedKeys = reservationIntervals(before.dateKey as string, before.startTime, duration)
        .map(interval => reservationLedgerKey(before.doctorId as string, interval.time));
      if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) {
        throw new ApiError('The appointment reservation does not match its scheduled time.', 409);
      }
      const ledger = ledgerFromSnapshot(branchId, before.dateKey as string, ledgerSnapshot.data(), {
        open: '', close: '', duration: 60, operatingDays: [], blockedSlots: [], unavailableSlots: [], closedDates: [], hoursConfigured: false
      });
      const released = releaseLedgerIntervals(ledger, before.doctorId, before.startTime, duration, reference);
      transaction.set(ledgerRef, { ...released, lastMutation: { kind: 'staffChangeRelease', key: keys[0], keys, reference, changeId } });
      transaction.update(appointmentRef, {
        status: 'Cancelled', pendingChangeId: deleteField(), lastChangeId: changeId,
        lastActivityId: activityRef.id, updatedAt: serverTimestamp()
      });
    } else {
      transaction.update(appointmentRef, {
        pendingChangeId: deleteField(), lastChangeId: changeId,
        lastActivityId: activityRef.id, updatedAt: serverTimestamp()
      });
    }
    transaction.update(changeRef, {
      status: decision === 'approve' ? 'approved' : 'rejected',
      decisionNote: decisionNote.trim(), decidedAt: serverTimestamp()
    });
    transaction.set(activityRef, activityRecord(
      actor,
      decision === 'approve' ? 'appointment.changeApproved' : 'appointment.changeRejected',
      'appointment', reference, 'Appointment', branchId, before.branchName
    ));
  });

  if (changeData.kind !== 'reschedule' || decision === 'reject') {
    await decideWithoutMove(changeData.kind as 'cancellation' | 'reschedule');
    return;
  }

  const dateKey = changeData.preferredDateKey;
  const start = typeof changeData.preferredSlot === 'string' ? parseAppointmentStart(changeData.preferredSlot) : null;
  if (typeof dateKey !== 'string' || !start || !isHourlyStart(start)) throw new ApiError('The requested date or time is invalid.', 409);
  const dateError = bookingDateError(dateKey);
  if (dateError) throw new ApiError(dateError, 409);
  if (typeof initialData.serviceId !== 'string' || typeof initialData.doctorId !== 'string'
    || typeof initialData.startTime !== 'string' || !Array.isArray(initialData.reservationIntervalKeys)) {
    throw new ApiError('This appointment does not have a verifiable doctor reservation and cannot be rescheduled online.', 409);
  }
  const duration = Number(initialData.durationMinutes);
  reservationIntervalCount(duration);

  const assignment = await fetchServiceAssignmentForBooking(initialData.serviceId, branchId);
  if (!assignment?.enabled) throw new ApiError('This service is no longer available at your branch.', 409);
  const candidates = await fetchDoctorsForBranch(branchId);
  const qualifiedCandidates = candidates.filter(doctor => doctor.active && doctor.branchId === branchId
    && (!changeData.preferredDoctorId || doctor.id === changeData.preferredDoctorId));
  if (!qualifiedCandidates.length) throw new ApiError('No active doctor assigned to this branch matches the patient’s request.', 409);
  const scheduleRef = doc(db, 'schedules', branchId);
  const branchRef = doc(db, 'branches', branchId);
  const serviceRef = doc(db, 'services', initialData.serviceId);
  const assignmentRef = doc(db, 'services', initialData.serviceId,
    assignment.source === 'branches' ? 'branches' : 'branchAssignments', branchId);
  const oldLedgerRef = doc(db, 'slots', ledgerDocId(branchId, initialData.dateKey as string));
  const targetLedgerRef = doc(db, 'slots', ledgerDocId(branchId, dateKey));
  const oldKeys = initialData.reservationIntervalKeys as string[];

  // Initialize an empty target ledger separately when needed. This harmless
  // preparatory write keeps the approval batch's reservation updates on
  // the bounded Rules update path; it never changes or releases the old ledger.
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(targetLedgerRef);
    if (!snapshot.exists()) {
      transaction.set(targetLedgerRef, {
        branchId,
        dateKey,
        schemaVersion: 2,
        reservations: {},
        blockedIntervals: {},
        isClosed: false,
        closedReason: null,
        lastMutation: null
      });
    }
  });

  for (const candidate of qualifiedCandidates) {
    const doctorRef = doc(db, 'doctors', candidate.id);
    let attemptedKeys: string[] = [];
    try {
      // The final transition is a Rules-validated atomic write batch. Reads
      // here provide useful errors only; Firestore Rules check current state
      // and reservation ownership at commit, so concurrent conflicts fail the
      // whole batch without releasing the old reservation.
      const [appointmentSnapshot, changeSnapshot, branchSnapshot, scheduleSnapshot, serviceSnapshot,
        assignmentSnapshot, doctorSnapshot, unavailableDateSnapshot, oldLedgerSnapshot, targetLedgerSnapshot] = await Promise.all([
        getDoc(appointmentRef), getDoc(changeRef), getDoc(branchRef), getDoc(scheduleRef), getDoc(serviceRef),
        getDoc(assignmentRef), getDoc(doctorRef), getDoc(doctorUnavailableDateRef(candidate.id, branchId, dateKey)), getDoc(oldLedgerRef), oldLedgerRef.path === targetLedgerRef.path
          ? Promise.resolve(null) : getDoc(targetLedgerRef)
      ]);
      if (!appointmentSnapshot.exists() || !changeSnapshot.exists() || !branchSnapshot.exists() || !scheduleSnapshot.exists()
        || !serviceSnapshot.exists() || !assignmentSnapshot.exists() || !doctorSnapshot.exists()) {
          throw new ApiError('Branch scheduling information changed or is incomplete. Refresh and try again.', 409);
      }
      const before = appointmentSnapshot.data();
      const change = changeSnapshot.data();
      if (before.branchId !== branchId || before.status !== 'Upcoming' || before.pendingChangeId !== changeId
        || change.status !== 'pending' || change.kind !== 'reschedule') {
        throw new ApiError('This request is no longer pending. Refresh the appointment.', 409);
      }
      const branch = branchSnapshot.data();
      const scheduleData = scheduleSnapshot.data();
      const service = serviceSnapshot.data();
      const assignmentData = assignmentSnapshot.data();
      const doctor = doctorSnapshot.data();
      if (unavailableDateSnapshot.exists()) {
        if (changeData.preferredDoctorId) throw new ApiError('The requested doctor is unavailable on that date. The original appointment was not changed.', 409);
        continue;
      }
      const configured = isValidOperatingWindow(scheduleData.open, scheduleData.close);
      if (branch.active !== true || !configured) throw new ApiError('This branch is inactive or has no explicitly configured operating hours.', 409);
      if (!isOperatingDay(dateKey, Array.isArray(scheduleData.operatingDays) ? scheduleData.operatingDays : [])) {
        throw new ApiError('This branch is regularly closed on the requested day.', 409);
      }
      if (service.active !== true || service.durationMinutes !== duration
        || assignmentData.branchId !== branchId || assignmentData.enabled !== true
        || (assignment.source !== 'branches' && assignmentData.serviceActive !== true)) {
        throw new ApiError('The service or its branch assignment is no longer eligible.', 409);
      }
      const liveDoctor: Doctor = { ...candidate, ...doctor, id: candidate.id,
        availabilityWindows: doctor.availabilityWindows as Doctor['availabilityWindows'] };
      if (!doctorCanCoverReservation(liveDoctor, branchId, dateKey, start, duration)) {
        throw new ApiError('The selected doctor is no longer available for the full service duration.', 409);
      }
      if (!isReservationWithinOperatingHours(start, duration, scheduleData.open, scheduleData.close)) {
        throw new ApiError('The requested time does not fit branch operating hours.', 409);
      }
      if (legacyDateIsBlocked(scheduleData, dateKey)) throw new ApiError('This date has historical closure data that has not been reviewed.', 409);
      const oldLedgerData = oldLedgerSnapshot.exists() ? oldLedgerSnapshot.data() : undefined;
      const targetLedgerData = oldLedgerRef.path === targetLedgerRef.path
        ? oldLedgerData
        : targetLedgerSnapshot?.exists() ? targetLedgerSnapshot.data() : undefined;
      const targetLedger = ledgerFromSnapshot(branchId, dateKey, targetLedgerData, patientScheduleFromData(scheduleData, branch));
      if (targetLedger.isClosed) throw new ApiError('The requested date is closed.', 409);
      const nextIntervals = reservationIntervals(dateKey, start, duration);
      if (nextIntervals.some(interval => branch.unavailableSlots?.includes(slotKeyOf(displaySlot(interval.time)))
        || targetLedger.blockedIntervals[slotKeyOf(displaySlot(interval.time))] === true
        || scheduleData.blockedSlots?.includes(`${dateKey}|${displaySlot(interval.time)}`))) {
        throw new ApiError('The requested time overlaps a blocked interval.', 409);
      }
      const nextKeys = nextIntervals.map(interval => reservationLedgerKey(candidate.id, interval.time));
      attemptedKeys = nextKeys;
      const oldDuration = Number(before.durationMinutes);
      if (!Number.isInteger(oldDuration) || oldDuration < 1 || oldDuration > 120) throw new ApiError('The current reservation duration is invalid.', 409);
      const expectedOldKeys = reservationIntervals(before.dateKey as string, before.startTime as string, oldDuration)
        .map(interval => reservationLedgerKey(before.doctorId as string, interval.time));
      if (oldKeys.length !== expectedOldKeys.length || oldKeys.some((key, index) => key !== expectedOldKeys[index])) {
        throw new ApiError('The current reservation cannot be verified.', 409);
      }
      const batch = writeBatch(db);
      if (oldLedgerRef.path === targetLedgerRef.path) {
        const fields: Record<string, unknown> = {
          lastMutation: { kind: 'staffMove', reference, changeId, previousKeys: oldKeys, keys: nextKeys }
        };
        nextKeys.forEach(key => { fields[`reservations.${key}`] = reference; });
        oldKeys.filter(key => !nextKeys.includes(key)).forEach(key => { fields[`reservations.${key}`] = deleteField(); });
        batch.update(oldLedgerRef, fields);
      } else {
        const newFields: Record<string, unknown> = {
          lastMutation: { kind: 'staffMoveReserve', reference, changeId, key: nextKeys[0], keys: nextKeys }
        };
        nextKeys.forEach(key => { newFields[`reservations.${key}`] = reference; });
        batch.update(targetLedgerRef, newFields);
        const releasedFields: Record<string, unknown> = {
          lastMutation: { kind: 'staffMoveRelease', reference, changeId, keys: oldKeys }
        };
        oldKeys.forEach(key => { releasedFields[`reservations.${key}`] = deleteField(); });
        batch.update(oldLedgerRef, releasedFields);
      }
      batch.update(appointmentRef, {
          dateKey,
          slot: displaySlot(start),
          startTime: start,
          startHour: Number(start.slice(0, 2)),
          appointmentDate: Timestamp.fromDate(new Date(`${dateKey}T00:00:00+08:00`)),
          appointmentAt: Timestamp.fromDate(new Date(`${dateKey}T${start}:00+08:00`)),
          slotKey: slotKeyOf(displaySlot(start)),
          doctorId: candidate.id,
          doctorName: doctor.name,
          doctorPreference: change.preferredDoctorId ? 'specific' : 'noPreference',
          preferredDoctorId: change.preferredDoctorId ?? null,
          reservationIntervalKeys: nextKeys,
          pendingChangeId: deleteField(),
          lastChangeId: changeId,
          lastActivityId: activityRef.id,
          updatedAt: serverTimestamp()
        });
      batch.update(changeRef, {
          status: 'approved', actualDoctorId: candidate.id,
          decisionNote: decisionNote.trim(), decidedAt: serverTimestamp()
        });
      batch.set(activityRef, activityRecord(
        actor, 'appointment.changeApproved', 'appointment', reference, 'Appointment', branchId, branch.name
      ));
      await batch.commit();
      return;
    } catch (error) {
      if (error instanceof FirebaseError && error.code === 'permission-denied') {
        if (!changeData.preferredDoctorId && attemptedKeys.length) {
          try {
            const latestLedger = (await getDoc(targetLedgerRef)).data();
            const reservationMap = latestLedger?.reservations as Record<string, string> | undefined;
            const conflictingOwner = attemptedKeys.some(key => reservationMap?.[key] && reservationMap[key] !== reference);
            if (conflictingOwner) continue;
          } catch {
            // Preserve the original authorization failure if conflict state
            // cannot be inspected; the UI will ask Staff to refresh.
          }
        }
        throw new ApiError('Firestore denied this decision. The request or reservation may have changed; refresh before retrying.', 403);
      }
      if (error instanceof ReservationConflictError || (error instanceof Error && /reserved|reservation conflict|no longer available/i.test(error.message))) {
        if (changeData.preferredDoctorId) throw new ApiError('The requested doctor or time is no longer available. The original appointment was not changed.', 409);
        continue;
      }
      throw error;
    }
  }
  throw new ApiError('No eligible doctor remains available at the requested time. The original appointment was not changed.', 409);
}

export async function cancelAppointment(reference: string) {
  const user = requireUser();
  return cancelAppointmentAtomically(reference, undefined, user.uid, true);
}

async function cancelAppointmentAtomically(reference: string, expectedBranchId?: string, expectedUid?: string, requestedOnly = false): Promise<Appointment> {
  const actor = expectedUid ? null : await prepareActivityActor('staff', expectedBranchId);
  const appointmentRef = doc(db, 'appointments', reference);
  const activityRef = actor ? doc(collection(db, 'activityLogs')) : null;
  const cancelled = await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(appointmentRef);
    if (!snapshot.exists()) throw new ApiError('Appointment not found.', 404);
    const data = snapshot.data();
    if (expectedUid && data.uid !== expectedUid) throw new ApiError('Appointment not found.', 404);
    if (expectedBranchId && data.branchId !== expectedBranchId) throw new ApiError('Appointment not found in your assigned branch.', 404);
    if (requestedOnly && data.status !== 'Requested') throw new ApiError('Upcoming appointments require a cancellation request to the clinic.', 409);
    if (!['Requested', 'Upcoming'].includes(data.status)) throw new ApiError(`Appointment cannot move from ${data.status} to Cancelled.`, 409);
    const reservationKeys = Array.isArray(data.reservationIntervalKeys)
      ? data.reservationIntervalKeys.filter((key): key is string => typeof key === 'string')
      : [];
    if (reservationKeys.length > 0 && typeof data.doctorId === 'string' && typeof data.startTime === 'string') {
      if (reservationKeys.length > 2) throw new ApiError('The appointment reservation is invalid. Contact the clinic for help.', 409);
      const ledgerRef = doc(db, 'slots', ledgerDocId(data.branchId as string, data.dateKey as string));
      const ledgerSnapshot = await transaction.get(ledgerRef);
      if (!ledgerSnapshot.exists()) throw new ApiError('The appointment reservation ledger could not be verified.', 409);
      const ledger = ledgerFromSnapshot(data.branchId as string, data.dateKey as string, ledgerSnapshot.data(), {
        open: '', close: '', duration: 60, operatingDays: [], blockedSlots: [], unavailableSlots: [], closedDates: [], hoursConfigured: false
      });
      const duration = Number(data.durationMinutes);
      const expectedKeys = reservationIntervals(data.dateKey as string, data.startTime, duration)
        .map(interval => reservationLedgerKey(data.doctorId as string, interval.time));
      if (expectedKeys.length !== reservationKeys.length || expectedKeys.some((key, index) => key !== reservationKeys[index])) {
        throw new ApiError('The appointment reservation does not match its scheduled time.', 409);
      }
      const updated = releaseLedgerIntervals(ledger, data.doctorId, data.startTime, duration, reference);
      transaction.set(ledgerRef, { ...updated, lastMutation: { kind: 'release', key: reservationKeys[0], keys: reservationKeys, reference } });
    } else {
      const slotKey = typeof data.slotKey === 'string' ? data.slotKey : slotKeyOf(data.slot as string);
      const slotRef = doc(db, 'slots', `${data.branchId as string}_${data.dateKey as string}_${slotKey}`);
      const slotSnapshot = await transaction.get(slotRef);
      if (slotSnapshot.exists() && slotSnapshot.data().reference !== reference) throw new ApiError('The appointment slot is no longer owned by this appointment.', 409);
      if (reservationKeys.length === 1) {
        const ledgerRef = doc(db, 'slots', ledgerDocId(data.branchId as string, data.dateKey as string));
        const ledgerSnapshot = await transaction.get(ledgerRef);
        if (!ledgerSnapshot.exists() || ledgerSnapshot.data().reservations?.[reservationKeys[0]] !== reference) {
          throw new ApiError('The appointment reservation ledger could not be verified.', 409);
        }
        const currentReservations = ledgerSnapshot.data().reservations as Record<string, string>;
        const reservations = { ...currentReservations };
        delete reservations[reservationKeys[0]];
        transaction.set(ledgerRef, { ...ledgerSnapshot.data(), reservations, lastMutation: {
          kind: 'release', key: reservationKeys[0], keys: reservationKeys, reference
        } });
      }
      transaction.delete(slotRef);
    }
    transaction.update(appointmentRef, {
      status: 'Cancelled',
      ...(activityRef ? { lastActivityId: activityRef.id } : {}),
      updatedAt: serverTimestamp()
    });
    if (activityRef && actor) {
      transaction.set(activityRef, activityRecord(
        actor, 'appointment.cancelled', 'appointment', reference, 'Appointment', data.branchId, data.branchName
      ));
    }
    return toAppointment(snapshot.id, data);
  });
  return { ...cancelled, status: 'Cancelled' } as Appointment;
}

/** Applies the approved Staff status transitions; Firestore rules enforce branch ownership and atomic slot release. */
export async function transitionStaffAppointment(reference: string, branchId: string, nextStatus: AppointmentStatus): Promise<Appointment> {
  if (!branchId) throw new ApiError('Your Staff account has no assigned branch.', 403);
  const appointmentRef = doc(db, 'appointments', reference);
  const snapshot = await getDoc(appointmentRef);
  if (!snapshot.exists() || snapshot.data().branchId !== branchId) {
    throw new ApiError('Appointment not found in your assigned branch.', 404);
  }

  const data = snapshot.data();
  const currentStatus = data.status as AppointmentStatus;
  if (!allowedStaffAppointmentTransitions(currentStatus).includes(nextStatus)) {
    throw new ApiError(`Appointment cannot move from ${currentStatus} to ${nextStatus}.`, 409);
  }

  if (nextStatus === 'Completed' && isAppointmentStartInFuture(data.dateKey, data.slot)) {
    throw new ApiError('Cannot mark completed before the scheduled appointment date and time.', 409);
  }

  if (nextStatus === 'Cancelled') {
    return cancelAppointmentAtomically(reference, branchId);
  } else {
    const actor = await prepareActivityActor('staff', branchId);
    const activityRef = doc(collection(db, 'activityLogs'));
    const batch = writeBatch(db);
    batch.update(appointmentRef, {
      status: nextStatus,
      lastActivityId: activityRef.id,
      updatedAt: serverTimestamp()
    });
    batch.set(activityRef, activityRecord(
      actor,
      nextStatus === 'Upcoming' ? 'appointment.approved' : 'appointment.completed',
      'appointment', reference, 'Appointment', branchId, data.branchName
    ));
    await batch.commit();
  }

  return { ...toAppointment(snapshot.id, data), status: nextStatus };
}

export function toDateKey(date: Date) {
  return calendarDateKey(date);
}

export function fromDateKey(key: string) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 4));
}

export function formatDay(key: string, style: 'short' | 'long' | 'full') {
  const date = fromDateKey(key);
  const options: Intl.DateTimeFormatOptions = style === 'short'
    ? { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' }
    : style === 'long'
      ? { timeZone: 'Asia/Manila', weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }
      : { timeZone: 'Asia/Manila', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };
  return new Intl.DateTimeFormat('en-US', options).format(date);
}

export function statusOf(appointment: Appointment): AppointmentStatus {
  if (appointment.status === 'Cancelled' || appointment.status === 'Completed') return appointment.status;
  if (appointment.dateKey >= manilaDateKey()) return appointment.status;
  return appointment.status === 'Upcoming' ? 'Completed' : 'Cancelled';
}
