import {
  collection,
  collectionGroup,
  doc,
  documentId,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  writeBatch,
  updateDoc,
  where
} from 'firebase/firestore';
import { FirebaseError } from 'firebase/app';
import type { DocumentData } from 'firebase/firestore';
import { db } from './firebase';
import { prepareAdminActivity } from './ActivityRecording';
import { reservationIntervalCount } from './ManilaTime';

export interface ServiceBranchAssignment {
  branchId: string;
  enabled: boolean;
  doctorIds: string[];
  updatedAt: Timestamp | null;
  /** Which persisted assignment generation supplied this booking eligibility. */
  source?: 'branchAssignments' | 'branches';
}

export interface ClinicService {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  requirements: string;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  branchAssignments: ServiceBranchAssignment[];
}

export type ServiceInput = Pick<ClinicService, 'name' | 'description' | 'durationMinutes' | 'requirements' | 'active'> & {
  branchAssignments: Pick<ServiceBranchAssignment, 'branchId' | 'enabled' | 'doctorIds'>[];
};

// The Admin save batch writes one event, the service, and at most six branch
// assignments. Rules are structured to stay within the 20-call batch budget.
export const MAX_SERVICE_BRANCH_ASSIGNMENTS = 6;

export function assertServiceDuration(durationMinutes: number): 1 | 2 {
  return reservationIntervalCount(durationMinutes);
}

function timestampOrNull(value: unknown) {
  return value instanceof Timestamp ? value : null;
}

function serviceFromData(id: string, data: DocumentData, branchAssignments: ServiceBranchAssignment[]): ClinicService {
  return {
    id,
    name: data.name as string,
    description: data.description as string,
    durationMinutes: data.durationMinutes as number,
    requirements: data.requirements as string,
    active: data.active === true,
    createdAt: timestampOrNull(data.createdAt),
    updatedAt: timestampOrNull(data.updatedAt),
    branchAssignments
  };
}

export async function fetchServices(): Promise<ClinicService[]> {
  const snapshot = await getDocs(query(collection(db, 'services'), orderBy('name')));
  return Promise.all(snapshot.docs.map(async serviceDoc => {
    const [legacySnapshot, currentSnapshot] = await Promise.all([
      getDocs(collection(db, 'services', serviceDoc.id, 'branches')),
      getDocs(collection(db, 'services', serviceDoc.id, 'branchAssignments'))
    ]);
    const assignments = new Map<string, ServiceBranchAssignment>();
    for (const assignmentDoc of legacySnapshot.docs) {
      const data = assignmentDoc.data();
      assignments.set(assignmentDoc.id, {
        branchId: typeof data.branchId === 'string' ? data.branchId : assignmentDoc.id,
        enabled: data.enabled === true,
        doctorIds: Array.isArray(data.doctorIds) ? data.doctorIds as string[] : [],
        updatedAt: timestampOrNull(data.updatedAt),
        source: 'branches'
      });
    }
    for (const assignmentDoc of currentSnapshot.docs) {
      const data = assignmentDoc.data();
      assignments.set(assignmentDoc.id, {
        branchId: typeof data.branchId === 'string' ? data.branchId : assignmentDoc.id,
        enabled: data.enabled === true,
        doctorIds: Array.isArray(data.doctorIds) ? data.doctorIds as string[] : [],
        updatedAt: timestampOrNull(data.updatedAt),
        source: 'branchAssignments'
      });
    }
    return serviceFromData(serviceDoc.id, serviceDoc.data(), [...assignments.values()]);
  }));
}

/** Public booking catalog. Rules only permit active global service records. */
export async function fetchActiveServicesForBooking(): Promise<ClinicService[]> {
  const snapshot = await getDocs(query(collection(db, 'services'), where('active', '==', true)));
  return snapshot.docs.map(serviceDoc => serviceFromData(serviceDoc.id, serviceDoc.data(), []))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** Booking reads only enabled assignments for the selected active service and branch. */
export async function fetchServiceAssignmentForBooking(serviceId: string, branchId: string): Promise<ServiceBranchAssignment | null> {
  if (!serviceId.trim() || !branchId.trim()) return null;
  const current = await getDocs(query(collection(db, 'services', serviceId, 'branchAssignments'), where(documentId(), '==', branchId), where('branchId', '==', branchId), where('enabled', '==', true), where('serviceActive', '==', true)));
  const currentAssignment = current.docs.find(item => item.id === branchId && item.data().branchId === branchId);
  if (currentAssignment) {
    return {
      branchId,
      enabled: true,
      doctorIds: Array.isArray(currentAssignment.data().doctorIds) ? currentAssignment.data().doctorIds as string[] : [],
      updatedAt: timestampOrNull(currentAssignment.data().updatedAt),
      source: 'branchAssignments'
    };
  }

  // Legacy assignments are fallback-only. Rules deny this read if a current
  // assignment exists, including a disabled one, so stale legacy data cannot
  // reactivate a branch that an Admin has turned off.
  let legacyAssignment;
  try {
    legacyAssignment = await getDoc(doc(db, 'services', serviceId, 'branches', branchId));
  } catch (error) {
    if (error instanceof FirebaseError && error.code === 'permission-denied') return null;
    throw error;
  }
  if (!legacyAssignment.exists() || legacyAssignment.id !== branchId || legacyAssignment.data().branchId !== branchId || legacyAssignment.data().enabled !== true) return null;
  const data = legacyAssignment.data();
  return {
    branchId,
    enabled: true,
    doctorIds: Array.isArray(data.doctorIds) ? data.doctorIds as string[] : [],
    updatedAt: timestampOrNull(data.updatedAt),
    source: 'branches'
  };
}

export async function saveService(input: ServiceInput, serviceId?: string): Promise<string> {
  assertServiceDuration(input.durationMinutes);
  if (input.branchAssignments.length > MAX_SERVICE_BRANCH_ASSIGNMENTS) {
    throw new Error(`A service can currently be assigned to at most ${MAX_SERVICE_BRANCH_ASSIGNMENTS} branches per atomic save. The Firestore Rules access-call budget must be revised before adding more branches.`);
  }
  const serviceReference = serviceId
    ? doc(db, 'services', serviceId)
    : doc(collection(db, 'services'));
  let action = 'service.created';
  if (serviceId) {
    const [existingService, existingAssignments] = await Promise.all([
      getDoc(serviceReference),
      getDocs(collection(db, 'services', serviceId, 'branchAssignments'))
    ]);
    if (!existingService.exists()) throw new Error('Service not found. Refresh the directory and try again.');
    const before = existingService.data();
    const changedActive = before.active !== input.active;
    const changedDefinition = before.name !== input.name
      || before.description !== input.description
      || before.durationMinutes !== input.durationMinutes
      || before.requirements !== input.requirements;
    const existingByBranch = new Map(existingAssignments.docs.map(item => [item.id, item.data()]));
    const changedAssignments = existingByBranch.size !== input.branchAssignments.length
      || input.branchAssignments.some(assignment => {
        const old = existingByBranch.get(assignment.branchId);
        return !old || old.enabled !== assignment.enabled
          || JSON.stringify(old.doctorIds) !== JSON.stringify(assignment.doctorIds);
      });
    action = changedActive
      ? input.active ? 'service.activated' : 'service.deactivated'
      : changedAssignments && !changedDefinition ? 'service.branchAssignments.updated' : 'service.updated';
  }
  const activity = await prepareAdminActivity({
    action,
    targetType: 'service',
    targetId: serviceReference.id,
    targetName: input.name,
    branchId: null,
    branchName: null
  });
  const batch = writeBatch(db);
  const serviceData = {
    name: input.name,
    description: input.description,
    durationMinutes: input.durationMinutes,
    requirements: input.requirements,
    active: input.active,
    updatedAt: serverTimestamp(),
    lastActivityId: activity.activityId
  };

  if (serviceId) batch.update(serviceReference, serviceData);
  else batch.set(serviceReference, { ...serviceData, createdAt: serverTimestamp() });

  for (const assignment of input.branchAssignments) {
    batch.set(doc(db, 'services', serviceReference.id, 'branchAssignments', assignment.branchId), {
      serviceId: serviceReference.id,
      branchId: assignment.branchId,
      serviceActive: input.active,
      enabled: assignment.enabled,
      doctorIds: assignment.doctorIds,
      updatedAt: serverTimestamp(),
      lastActivityId: activity.activityId
    });
  }

  batch.set(activity.activityRef, activity.record);
  await batch.commit();
  return serviceReference.id;
}

/** Narrow client write for the future Staff branch-toggle workflow. Firestore
 * rules must authorize the branch owner before callers expose this action. */
export async function updateBranchServiceEnabled(serviceId: string, branchId: string, enabled: boolean): Promise<void> {
  if (!serviceId.trim() || !branchId.trim()) throw new Error('A service and branch are required.');
  await updateDoc(doc(db, 'services', serviceId, 'branchAssignments', branchId), {
    enabled,
    updatedAt: serverTimestamp()
  });
}

/**
 * Copies legacy assignments without deleting or overwriting either source record.
 * Call only from an authenticated Admin workflow after reviewing the migration.
 */
export async function copyLegacyServiceAssignments(): Promise<number> {
  const servicesSnapshot = await getDocs(collection(db, 'services'));
  let copied = 0;
  for (const serviceDoc of servicesSnapshot.docs) {
    const [legacySnapshot, currentSnapshot] = await Promise.all([
      getDocs(collection(db, 'services', serviceDoc.id, 'branches')),
      getDocs(collection(db, 'services', serviceDoc.id, 'branchAssignments'))
    ]);
    const assignments: ServiceInput['branchAssignments'] = currentSnapshot.docs.map(item => {
      const data = item.data();
      return {
        branchId: item.id,
        enabled: data.enabled === true,
        doctorIds: Array.isArray(data.doctorIds) ? data.doctorIds as string[] : []
      };
    });
    const existing = new Set(currentSnapshot.docs.map(item => item.id));
    let serviceCopies = 0;
    for (const assignmentDoc of legacySnapshot.docs) {
      if (existing.has(assignmentDoc.id)) continue;
      const data = assignmentDoc.data();
      if (typeof data.enabled !== 'boolean' || !Array.isArray(data.doctorIds)) {
        throw new Error(`Legacy assignment ${assignmentDoc.ref.path} has invalid fields; nothing for this service was copied.`);
      }
      if (typeof data.branchId === 'string' && data.branchId !== assignmentDoc.id) {
        throw new Error(`Legacy assignment ${assignmentDoc.ref.path} has a branchId/document ID mismatch; nothing for this service was copied.`);
      }
      assignments.push({
        branchId: assignmentDoc.id,
        enabled: data.enabled,
        doctorIds: data.doctorIds
      });
      existing.add(assignmentDoc.id);
      serviceCopies += 1;
    }
    if (serviceCopies > 0) {
      if (assignments.length > MAX_SERVICE_BRANCH_ASSIGNMENTS) {
        throw new Error(`Service ${serviceDoc.id} has more than ${MAX_SERVICE_BRANCH_ASSIGNMENTS} branch assignments and cannot be copied in one Rules-safe atomic save.`);
      }
      const data = serviceDoc.data();
      await saveService({
        name: String(data.name ?? ''),
        description: String(data.description ?? ''),
        durationMinutes: Number(data.durationMinutes),
        requirements: String(data.requirements ?? ''),
        active: data.active === true,
        branchAssignments: assignments
      }, serviceDoc.id);
      copied += serviceCopies;
    }
  }
  return copied;
}

/** Collection-group query constrained by the authenticated Staff profile branch. */
export async function fetchStaffBranchServices(branchId: string): Promise<ClinicService[]> {
  if (!branchId.trim()) throw new Error('Your Staff account has no assigned branch.');
  // Query both states separately so disabled assignments remain visible and
  // can be re-enabled. Every query is explicit about branch, global service
  // state, and the assignment's enabled value.
  const [enabledSnapshot, disabledSnapshot] = await Promise.all([true, false].map(enabled => getDocs(query(
    collectionGroup(db, 'branchAssignments'),
    where('branchId', '==', branchId),
    where('serviceActive', '==', true),
    where('enabled', '==', enabled)
  ))));
  const assignmentDocs = [...enabledSnapshot.docs, ...disabledSnapshot.docs];
  const records = await Promise.all(assignmentDocs.map(async assignmentDoc => {
    const serviceReference = assignmentDoc.ref.parent.parent;
    if (!serviceReference || assignmentDoc.data().branchId !== branchId) return null;
    let serviceSnapshot;
    try { serviceSnapshot = await getDoc(serviceReference); }
    catch { return null; }
    if (!serviceSnapshot.exists() || serviceSnapshot.data().active !== true) return null;
    const data = assignmentDoc.data();
    const assignment: ServiceBranchAssignment = {
      branchId,
      enabled: data.enabled === true,
      doctorIds: Array.isArray(data.doctorIds) ? data.doctorIds as string[] : [],
      updatedAt: timestampOrNull(data.updatedAt)
    };
    return serviceFromData(serviceReference.id, serviceSnapshot.data(), [assignment]);
  }));
  return records.filter((service): service is ClinicService => service !== null);
}
