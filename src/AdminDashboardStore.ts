import { collection, getCountFromServer, onSnapshot, query, where } from 'firebase/firestore';
import type { Unsubscribe } from 'firebase/firestore';
import { db } from './firebase';
import { fetchDoctors } from './doctorstorage';
import type { Doctor } from './doctorstorage';
import { fetchBranchRecords } from './BranchProvide';
import type { BranchRecord } from './BranchProvide';
import { fetchServices } from './ServiceStore';
import type { ClinicService } from './ServiceStore';
import { countEligibleStaffProfiles } from './AdminDashboardMetrics';

export type DashboardMetricStatus = 'loading' | 'ready' | 'error';

export interface DashboardLiveMetric {
  value: number | null;
  status: DashboardMetricStatus;
  error: 'permission-denied' | 'unavailable' | null;
}

export interface AdminDashboardLiveCounts {
  activeStaff: DashboardLiveMetric;
  registeredPatients: DashboardLiveMetric;
  activeServices: DashboardLiveMetric;
}

export function initialAdminDashboardLiveCounts(): AdminDashboardLiveCounts {
  const loadingMetric = (): DashboardLiveMetric => ({ value: null, status: 'loading', error: null });
  return {
    activeStaff: loadingMetric(),
    registeredPatients: loadingMetric(),
    activeServices: loadingMetric()
  };
}

function failedMetric(error: unknown): DashboardLiveMetric {
  const permissionDenied = typeof error === 'object' && error !== null && 'code' in error
    && error.code === 'permission-denied';
  return {
    value: null,
    status: 'error',
    error: permissionDenied ? 'permission-denied' : 'unavailable'
  };
}

/** Real-time, role-scoped dashboard metrics; Patient aggregation returns only a count, never profile fields. */
export function subscribeAdminDashboardCounts(
  onChange: (counts: AdminDashboardLiveCounts) => void
): Unsubscribe {
  let activeBranchIds: string[] | null = null;
  let staffProfiles: { role?: unknown; active?: unknown; provisioningStatus?: unknown; branchId?: unknown }[] | null = null;
  let branchError: DashboardLiveMetric | null = null;
  let staffError: DashboardLiveMetric | null = null;
  let liveCounts = initialAdminDashboardLiveCounts();
  let closed = false;

  const publish = () => {
    if (closed) return;
    if (branchError || staffError) {
      liveCounts = { ...liveCounts, activeStaff: branchError ?? staffError! };
    } else if (activeBranchIds && staffProfiles) {
      liveCounts = {
        ...liveCounts,
        activeStaff: {
          value: countEligibleStaffProfiles(staffProfiles, activeBranchIds.map(id => ({ id, active: true }))),
          status: 'ready',
          error: null
        }
      };
    }
    onChange(liveCounts);
  };

  const stopBranches = onSnapshot(query(collection(db, 'branches'), where('active', '==', true)), snapshot => {
    activeBranchIds = snapshot.docs.map(branch => branch.id);
    branchError = null;
    publish();
  }, error => {
    branchError = failedMetric(error);
    publish();
  });

  const stopStaff = onSnapshot(query(collection(db, 'users'), where('role', '==', 'staff')), snapshot => {
    staffProfiles = snapshot.docs.map(profile => profile.data());
    staffError = null;
    publish();
  }, error => {
    staffError = failedMetric(error);
    publish();
  });

  const stopServices = onSnapshot(query(collection(db, 'services'), where('active', '==', true)), snapshot => {
    liveCounts = { ...liveCounts, activeServices: { value: snapshot.size, status: 'ready', error: null } };
    publish();
  }, error => {
    liveCounts = { ...liveCounts, activeServices: failedMetric(error) };
    publish();
  });

  void getCountFromServer(query(collection(db, 'users'), where('role', '==', 'patient')))
    .then(snapshot => {
      if (closed) return;
      liveCounts = { ...liveCounts, registeredPatients: { value: snapshot.data().count, status: 'ready', error: null } };
      onChange(liveCounts);
    })
    .catch(error => {
      if (closed) return;
      liveCounts = { ...liveCounts, registeredPatients: failedMetric(error) };
      onChange(liveCounts);
    });

  return () => {
    closed = true;
    stopBranches();
    stopStaff();
    stopServices();
  };
}

export type AdminBranch = BranchRecord;

export interface BranchAppointmentCount {
  branchId: string;
  branchName: string;
  count: number;
}

export interface AdminDashboardData {
  branches: AdminBranch[] | null;
  doctors: Doctor[] | null;
  services: ClinicService[] | null;
  appointmentsToday: number | null;
  pendingToday: number | null;
  completedToday: number | null;
  cancelledToday: number | null;
  appointmentsByBranch: BranchAppointmentCount[] | null;
}

async function safeLoad<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch {
    return null;
  }
}

async function countAppointments(dateKey: string, branchId?: string, status?: string): Promise<number> {
  const constraints = [where('dateKey', '==', dateKey)];
  if (branchId) constraints.push(where('branchId', '==', branchId));
  if (status) constraints.push(where('status', '==', status));
  const snapshot = await getCountFromServer(query(collection(db, 'appointments'), ...constraints));
  return snapshot.data().count;
}

export async function fetchAdminDashboardData(dateKey: string): Promise<AdminDashboardData> {
  const [branches, doctors, services, appointmentsToday, pendingToday, completedToday, cancelledToday] = await Promise.all([
    safeLoad(fetchBranchRecords),
    safeLoad(fetchDoctors),
    safeLoad(fetchServices),
    safeLoad(() => countAppointments(dateKey)),
    safeLoad(() => countAppointments(dateKey, undefined, 'Requested')),
    safeLoad(() => countAppointments(dateKey, undefined, 'Completed')),
    safeLoad(() => countAppointments(dateKey, undefined, 'Cancelled'))
  ]);

  const appointmentsByBranch = branches
    ? await safeLoad(async () => Promise.all(
        branches.filter(branch => branch.active).map(async branch => ({
          branchId: branch.id,
          branchName: branch.name,
          count: await countAppointments(dateKey, branch.id)
        }))
      ))
    : null;

  return {
    branches,
    doctors,
    services,
    appointmentsToday,
    pendingToday,
    completedToday,
    cancelledToday,
    appointmentsByBranch
  };
}
