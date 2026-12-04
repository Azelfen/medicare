import {addDoc, collection, deleteDoc, doc, FieldPath, getDoc, getDocs, orderBy, query, updateDoc, where} from 'firebase/firestore';
import { db } from './firebase';
import { emptyWeeklyAvailability, hasConfiguredWeeklyAvailability, isValidOperatingWindow, isValidWeeklyAvailability, isWithinWeeklyAvailability } from './ManilaTime';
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

export type doctorinput = Omit<Doctor, 'id' | 'availabilityWindows'> & { availabilityWindows?: DoctorAvailabilityWindow };

const weekdays = new Set<DoctorWeekday>(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);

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
    await addDoc(collection(db, 'doctors'), input);
}

export async function updateDoctor(id: string, changes: Partial<doctorinput>){
    await updateDoc(doc(db, 'doctors', id), changes);
}

/** Writes only the structured availability field; Rules remain the authorization boundary. */
export async function updateDoctorAvailability(id: string, availabilityWindows: DoctorAvailabilityWindow): Promise<void> {
    if (!id.trim() || !isValidWeeklyAvailability(availabilityWindows)) {
        throw new Error('Doctor availability must contain one valid window or null for each weekday.');
    }
    const reference = doc(db, 'doctors', id);
    const snapshot = await getDoc(reference);
    if (!snapshot.exists()) throw new Error('Doctor not found.');
    let current = normalizeDoctorAvailability(snapshot.data().availabilityWindows);
    if (!('availabilityWindows' in snapshot.data())) {
        await updateDoc(reference, { availabilityWindows: emptyWeeklyAvailability() });
        current = emptyWeeklyAvailability();
    }
    let savedDays = 0;
    try {
        for (const weekday of weekdays) {
            if (JSON.stringify(current[weekday]) === JSON.stringify(availabilityWindows[weekday])) continue;
            await updateDoc(reference, new FieldPath('availabilityWindows', weekday), availabilityWindows[weekday]);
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
    await updateDoc(current.ref, new FieldPath('availabilityWindows', weekday), window);
}

export async function deleteDoctor (id: string) {
    await deleteDoc (doc(db, 'doctors', id));
}
