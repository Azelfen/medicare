import {collection, deleteDoc, doc, FieldPath, getDoc, getDocs, orderBy, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch} from 'firebase/firestore';
import { db } from './firebase';
import { auth } from './firebase';
import { prepareAdminActivity } from './ActivityRecording';
import { daysFromManilaToday, emptyWeeklyAvailability, hasConfiguredWeeklyAvailability, isValidDateKey, isValidOperatingWindow, isValidWeeklyAvailability, isWithinWeeklyAvailability } from './ManilaTime';
import type { ClinicWeekday, WeeklyAvailability } from './ManilaTime';

export type DoctorWeekday = ClinicWeekday;

/** One optional continuous availability window per weekday. */
export type DoctorAvailabilityWindow = WeeklyAvailability;

export interface Doctor {
  id: string;
  name: string;
  specialty: string;
  branchId: string;
  days: string;
  active: boolean;
  availabilityWindows: DoctorAvailabilityWindow;
}

export interface DoctorUnavailableDate {
  dateKey: string;
  branchId: string;
}

export type doctorinput = Omit<Doctor, 'id' | 'availabilityWindows'> & { availabilityWindows?: DoctorAvailabilityWindow };

const weekdays = new Set<DoctorWeekday>(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);

/** Date exceptions live below a doctor and branch, separate from recurring weekdays. */
export function doctorUnavailableDateRef(doctorId: string, branchId: string, dateKey: string) {
    return doc(db, 'doctors', doctorId, 'branches', branchId, 'unavailableDates', dateKey);
}

export async function fetchDoctorUnavailableDates(doctorId: string, branchId: string): Promise<DoctorUnavailableDate[]> {
    if (!doctorId.trim() || !branchId.trim()) return [];
    const snapshot = await getDocs(collection(db, 'doctors', doctorId, 'branches', branchId, 'unavailableDates'));
    return snapshot.docs.flatMap(item => {
        const data = item.data();
        return data.branchId === branchId && data.dateKey === item.id && isValidDateKey(item.id)
            ? [{ branchId, dateKey: item.id }]
            : [];
    }).sort((left, right) => left.dateKey.localeCompare(right.dateKey));
}

/** Reads only the requested date documents so patient booking does not need collection-list permission. */
export async function fetchDoctorUnavailableDateKeys(doctorId: string, branchId: string, dateKeys: string[]): Promise<string[]> {
    if (!doctorId.trim() || !branchId.trim() || dateKeys.length === 0) return [];
    const snapshots = await Promise.all(dateKeys.map(dateKey => getDoc(doctorUnavailableDateRef(doctorId, branchId, dateKey))));
    return dateKeys.filter((_, index) => snapshots[index].exists());
}

export async function markDoctorUnavailableDate(doctorId: string, branchId: string, dateKey: string): Promise<void> {
    if (!doctorId.trim() || !branchId.trim() || !isValidDateKey(dateKey)) {
        throw new Error('Choose a valid calendar date for this doctor.');
    }
    if ((daysFromManilaToday(dateKey) ?? -1) < 0) {
        throw new Error('A past date cannot be marked unavailable.');
    }
    const doctor = await getDoc(doc(db, 'doctors', doctorId));
    if (!doctor.exists() || doctor.data().branchId !== branchId) {
        throw new Error('This doctor is no longer assigned to your branch. Refresh and try again.');
    }
    const reference = doctorUnavailableDateRef(doctorId, branchId, dateKey);
    if ((await getDoc(reference)).exists()) throw new Error('This date is already marked unavailable.');
    await setDoc(reference, { branchId, dateKey, createdAt: serverTimestamp() });
}

export async function restoreDoctorAvailabilityDate(doctorId: string, branchId: string, dateKey: string): Promise<void> {
    if (!doctorId.trim() || !branchId.trim() || !isValidDateKey(dateKey)) {
        throw new Error('The unavailable date record is invalid. Refresh and try again.');
    }
    const doctor = await getDoc(doc(db, 'doctors', doctorId));
    if (!doctor.exists() || doctor.data().branchId !== branchId) {
        throw new Error('This doctor is no longer assigned to your branch. Refresh and try again.');
    }
    const reference = doctorUnavailableDateRef(doctorId, branchId, dateKey);
    if ((await getDoc(reference)).exists()) await deleteDoc(reference);
}

export function normalizeDoctorAvailability(value: unknown): DoctorAvailabilityWindow {
    const availability = emptyWeeklyAvailability();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return availability;
    const input = value as Record<string, unknown>;
    for (const weekday of weekdays) {
        const entry = input[weekday];
        if (entry === null || entry === undefined) continue;
        if (typeof entry !== 'object' || Array.isArray(entry)) continue;
        const window = entry as Record<string, unknown>;
        if (typeof window.start === 'string' && typeof window.end === 'string'
            && Object.keys(window).every(key => key === 'start' || key === 'end')
            && isValidOperatingWindow(window.start, window.end)) {
            availability[weekday] = { start: window.start, end: window.end };
        }
    }
    return availability;
}

function doctorFromData(id: string, data: Record<string, unknown>): Doctor {
    return {
        id,
        name: data.name as string,
        specialty: data.specialty as string,
        branchId: data.branchId as string,
        days: typeof data.days === 'string' ? data.days : '',
        active: data.active !== false,
        availabilityWindows: normalizeDoctorAvailability(data.availabilityWindows)
    };
}

export function doctorHasConfiguredAvailability(doctor: Doctor): boolean {
    return hasConfiguredWeeklyAvailability(doctor.availabilityWindows);
}

export function doctorCanCoverReservation(
    doctor: Doctor,
    branchId: string,
    dateKey: string,
    start: string,
    durationMinutes: number
): boolean {
    if (!doctor.active || doctor.branchId !== branchId) return false;
    return isWithinWeeklyAvailability(dateKey, start, durationMinutes, doctor.availabilityWindows);
}

export async function fetchDoctors(): Promise<Doctor[]> {
    const snapshot = await getDocs(query(collection(db, 'doctors'), orderBy('name')));
    return snapshot.docs.map(item => doctorFromData(item.id, item.data()));
}

export async function fetchDoctorsForBranch(branchId: string): Promise<Doctor[]> {
    if (!branchId) return [];
    const snapshot = await getDocs(query(collection(db, 'doctors'), where('branchId', '==', branchId)));
    return snapshot.docs.map(item => doctorFromData(item.id, item.data())).sort((a, b) => a.name.localeCompare(b.name));
}

export async function addDoctor(input: doctorinput) {
    const reference = doc(collection(db, 'doctors'));
    const activity = await prepareAdminActivity({
        action: 'doctor.created', targetType: 'doctor', targetId: reference.id,
        targetName: input.name, branchId: input.branchId
    });
    const batch = writeBatch(db);
    batch.set(reference, { ...input, lastActivityId: activity.activityId });
    batch.set(activity.activityRef, activity.record);
    await batch.commit();
}

export async function updateDoctor(id: string, changes: Partial<doctorinput>){
    const reference = doc(db, 'doctors', id);
    const snapshot = await getDoc(reference);
    if (!snapshot.exists()) throw new Error('Doctor not found. Refresh the directory and try again.');
    const before = doctorFromData(snapshot.id, snapshot.data());
    const branchId = changes.branchId ?? before.branchId;
    const name = changes.name ?? before.name;
    const action = changes.active !== undefined && changes.active !== before.active
        ? changes.active ? 'doctor.activated' : 'doctor.deactivated'
        : branchId !== before.branchId ? 'doctor.branchTransferred' : 'doctor.updated';
    const activity = await prepareAdminActivity({
        action, targetType: 'doctor', targetId: id, targetName: name, branchId
    });
    const batch = writeBatch(db);
    batch.update(reference, { ...changes, lastActivityId: activity.activityId });
    batch.set(activity.activityRef, activity.record);
    await batch.commit();
}

/** Writes only the structured availability field; Rules remain the authorization boundary. */
export async function updateDoctorAvailability(id: string, availabilityWindows: DoctorAvailabilityWindow): Promise<void> {
    if (!id.trim() || !isValidWeeklyAvailability(availabilityWindows)) {
        throw new Error('Doctor availability must contain one valid window or null for each weekday.');
    }
    const reference = doc(db, 'doctors', id);
    const snapshot = await getDoc(reference);
    if (!snapshot.exists()) throw new Error('Doctor not found.');
    const branchId = snapshot.data().branchId;
    let current = normalizeDoctorAvailability(snapshot.data().availabilityWindows);
    if (!('availabilityWindows' in snapshot.data())) {
        await updateDoctor(id, { availabilityWindows: emptyWeeklyAvailability() });
        current = emptyWeeklyAvailability();
    }
    let savedDays = 0;
    try {
        for (const weekday of weekdays) {
            if (JSON.stringify(current[weekday]) === JSON.stringify(availabilityWindows[weekday])) continue;
            await updateDoctorWeekdayAvailability(id, branchId, weekday, availabilityWindows[weekday]);
            current = { ...current, [weekday]: availabilityWindows[weekday] };
            savedDays += 1;
        }
    } catch (error) {
        if (savedDays > 0) {
            throw new Error(`Availability was partially saved (${savedDays} weekday${savedDays === 1 ? '' : 's'}). Refresh before retrying.`, { cause: error });
        }
        throw error;
    }
}

/** Staff-safe single-weekday edit. Rules enforce the same branch and field boundary server-side. */
export async function updateDoctorWeekdayAvailability(
    id: string,
    branchId: string,
    weekday: DoctorWeekday,
    window: DoctorAvailabilityWindow[DoctorWeekday]
): Promise<void> {
    if (!id.trim() || !branchId.trim() || !weekdays.has(weekday)) throw new Error('A doctor, branch, and weekday are required.');
    const current = await getDoc(doc(db, 'doctors', id));
    if (!current.exists() || current.data().branchId !== branchId) throw new Error('Doctor not found in your assigned branch.');
    const next = { ...normalizeDoctorAvailability(current.data().availabilityWindows), [weekday]: window };
    if (!isValidWeeklyAvailability(next)) throw new Error('Enter a valid availability window or leave this weekday unavailable.');
    const actorUid = auth.currentUser?.uid;
    if (!actorUid) throw new Error('Sign in before changing doctor availability.');
    const actorProfile = await getDoc(doc(db, 'users', actorUid));
    if (actorProfile.data()?.role === 'admin') {
        const activity = await prepareAdminActivity({
            action: 'doctor.updated', targetType: 'doctor', targetId: id,
            targetName: current.data().name, branchId
        });
        const batch = writeBatch(db);
        batch.update(current.ref, new FieldPath('availabilityWindows', weekday), window, 'lastActivityId', activity.activityId);
        batch.set(activity.activityRef, activity.record);
        await batch.commit();
        return;
    }
    if (actorProfile.data()?.role !== 'staff') throw new Error('Only authorized Staff or Admin users can change doctor availability.');
    let initializedAvailability = false;
    if (!('availabilityWindows' in current.data())) {
        initializedAvailability = await runTransaction(db, async transaction => {
            const latest = await transaction.get(current.ref);
            if (!latest.exists() || latest.data().branchId !== branchId) {
                throw new Error('Doctor not found in your assigned branch. Refresh and try again.');
            }
            if ('availabilityWindows' in latest.data()) return false;
            transaction.update(current.ref, { availabilityWindows: emptyWeeklyAvailability() });
            return true;
        });
    }
    try {
        await updateDoc(current.ref, new FieldPath('availabilityWindows', weekday), window);
    } catch (error) {
        if (initializedAvailability) {
            throw new Error('The weekly schedule was initialized, but the selected weekday was not saved. Retry Save Changes.', { cause: error });
        }
        throw error;
    }
}

export async function deleteDoctor (id: string) {
    const reference = doc(db, 'doctors', id);
    const snapshot = await getDoc(reference);
    if (!snapshot.exists()) throw new Error('Doctor not found.');
    const doctor = doctorFromData(snapshot.id, snapshot.data());
    const activity = await prepareAdminActivity({
        action: 'doctor.deleted', targetType: 'doctor', targetId: id,
        targetName: doctor.name, branchId: doctor.branchId
    });
    const batch = writeBatch(db);
    batch.delete(reference);
    batch.set(doc(db, 'activityLogs', `doctor-deleted-${id}`), activity.record);
    await batch.commit();
}
