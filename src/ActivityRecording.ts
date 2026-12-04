import { auth, db } from './firebase';
import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  writeBatch
} from 'firebase/firestore';

export interface AuditedBranchData {
  order: number;
  name: string;
  address: string;
  phone: string;
  hours: string;
  active: boolean;
}

async function adminActor() {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Sign in as an Admin before recording this change.');

  const profile = await getDoc(doc(db, 'users', currentUser.uid));
  const data = profile.data();
  if (!profile.exists() || data?.role !== 'admin' || typeof data.name !== 'string' || !data.name.trim()) {
    throw new Error('A complete Admin profile is required to record this change.');
  }

  return { actorUid: currentUser.uid, actorName: data.name, actorRole: 'admin' as const };
}

export interface AdminActivityInput {
  action: string;
  targetType: 'branch' | 'staff' | 'doctor' | 'service' | 'schedule';
  targetId: string;
  targetName: string;
  branchId: string | null;
  branchName?: string | null;
}

export type ActivityActorRole = 'admin' | 'staff' | 'patient';

export interface ActivityActor {
  actorUid: string;
  actorName: string;
  actorRole: ActivityActorRole;
}

/**
 * Resolves the signed-in actor before starting a source transaction. Rules
 * revalidate the role, branch, and source operation at commit time. Patient
 * names are deliberately omitted from activity records.
 */
export async function prepareActivityActor(role: 'patient' | 'staff', branchId?: string): Promise<ActivityActor> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Sign in before recording this activity.');

  const profileSnapshot = await getDoc(doc(db, 'users', currentUser.uid));
  const profile = profileSnapshot.data();
  if (!profileSnapshot.exists() || profile?.role !== role) {
    throw new Error(`A valid ${role === 'staff' ? 'Staff' : 'Patient'} profile is required.`);
  }

  if (role === 'staff') {
    if (profile.active !== true || profile.provisioningStatus !== 'complete'
      || typeof profile.branchId !== 'string' || profile.branchId !== branchId) {
      throw new Error('Your active Staff profile must be assigned to this branch.');
    }
    if (typeof profile.name !== 'string' || !profile.name.trim()) {
      throw new Error('A complete Staff profile is required to record this activity.');
    }
    return { actorUid: currentUser.uid, actorName: profile.name, actorRole: 'staff' };
  }

  // The stable generic label avoids copying patient identity into audit logs.
  return { actorUid: currentUser.uid, actorName: 'Patient', actorRole: 'patient' };
}

export function activityRecord(
  actor: ActivityActor,
  action: string,
  targetType: 'appointment' | 'schedule',
  targetId: string,
  targetName: string,
  branchId: string,
  branchName: string
) {
  return {
    ...actor,
    action,
    targetType,
    targetId,
    targetName,
    branchId,
    branchName,
    createdAt: serverTimestamp()
  };
}

export async function prepareStaffScheduleActivity(branchId: string, action: string) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Sign in before editing branch schedule exceptions.');
  const profileSnapshot = await getDoc(doc(db, 'users', currentUser.uid));
  if (profileSnapshot.data()?.role === 'admin') return null;
  const actor = await prepareActivityActor('staff', branchId);
  const branchSnapshot = await getDoc(doc(db, 'branches', branchId));
  if (!branchSnapshot.exists() || branchSnapshot.data().active !== true) {
    throw new Error('Your assigned branch is no longer active. Refresh and try again.');
  }
  const branchName = branchSnapshot.data().name;
  if (typeof branchName !== 'string' || !branchName.trim()) throw new Error('The assigned branch name is unavailable.');
  const activityRef = doc(collection(db, 'activityLogs'));
  return {
    activityId: activityRef.id,
    activityRef,
    record: (targetId: string, targetName: string) => activityRecord(
      actor, action, 'schedule', targetId, targetName, branchId, branchName
    )
  };
}

export async function prepareAdminActivity(input: AdminActivityInput) {
  const actor = await adminActor();
  let branchName = input.branchName ?? null;
  if (input.branchId && !branchName) {
    const branch = await getDoc(doc(db, 'branches', input.branchId));
    if (!branch.exists()) throw new Error('The activity branch no longer exists. Refresh and try again.');
    branchName = typeof branch.data().name === 'string' ? branch.data().name : '';
  }
  if (input.branchId && !branchName) throw new Error('The activity branch name is unavailable.');

  const activityRef = doc(collection(db, 'activityLogs'));
  return {
    activityId: activityRef.id,
    activityRef,
    record: {
      ...actor,
      ...input,
      branchName,
      createdAt: serverTimestamp()
    }
  };
}

/**
 * Commits a branch change and its audit event together. Firestore Rules require
 * both writes and verify that the branch's lastActivityId points to this event.
 */
export async function commitBranchActivity(
  action: 'branch.created' | 'branch.updated',
  branchId: string,
  branch: AuditedBranchData
): Promise<void> {
  const activity = await prepareAdminActivity({
    action,
    targetType: 'branch',
    targetId: branchId,
    targetName: branch.name,
    branchId,
    branchName: branch.name
  });
  const branchRef = doc(db, 'branches', branchId);
  const batch = writeBatch(db);

  batch.set(branchRef, { ...branch, lastActivityId: activity.activityId });
  batch.set(activity.activityRef, activity.record);

  await batch.commit();
}

export async function deleteBranchWithActivity(branchId: string, branchName: string): Promise<void> {
  const activity = await prepareAdminActivity({
    action: 'branch.deleted', targetType: 'branch', targetId: branchId,
    targetName: branchName, branchId, branchName
  });
  const branchRef = doc(db, 'branches', branchId);
  // A branch can be deleted only once, so the deterministic event reference
  // lets Rules tie its deletion to the same batch without a writable pointer.
  const activityRef = doc(db, 'activityLogs', `branch-deleted-${branchId}`);
  const batch = writeBatch(db);

  batch.delete(branchRef);
  batch.set(activityRef, activity.record);
  await batch.commit();
}

