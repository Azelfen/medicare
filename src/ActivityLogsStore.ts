import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  QueryConstraint,
  startAfter,
  Timestamp
} from 'firebase/firestore';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { db } from './firebase';

export interface ActivityLogRecord {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: 'admin' | 'staff' | 'patient';
  action: string;
  targetType: string;
  targetId: string;
  targetName: string;
  branchId: string | null;
  branchName: string | null;
  createdAt: number;
}

export type ActivityLogsCursor = QueryDocumentSnapshot<DocumentData>;

export interface ActivityLogsPage {
  records: ActivityLogRecord[];
  cursor: ActivityLogsCursor | null;
  hasMore: boolean;
}

function activityFromSnapshot(snapshot: QueryDocumentSnapshot<DocumentData>): ActivityLogRecord | null {
  const data = snapshot.data();
  const createdAt = data.createdAt instanceof Timestamp
    ? data.createdAt.toMillis()
    : typeof data.createdAt === 'number' ? data.createdAt : null;
  if (typeof data.actorUid !== 'string'
    || typeof data.actorName !== 'string'
    || (data.actorRole !== 'admin' && data.actorRole !== 'staff' && data.actorRole !== 'patient')
    || typeof data.action !== 'string'
    || typeof data.targetType !== 'string'
    || typeof data.targetId !== 'string'
    || typeof data.targetName !== 'string'
    || createdAt === null) return null;

  return {
    id: snapshot.id,
    actorUid: data.actorUid,
    actorName: data.actorName,
    actorRole: data.actorRole,
    action: data.action,
    targetType: data.targetType,
    targetId: data.targetId,
    targetName: data.targetName,
    branchId: typeof data.branchId === 'string' ? data.branchId : null,
    branchName: typeof data.branchName === 'string' ? data.branchName : null,
    createdAt
  };
}

export async function fetchActivityLogsPage(
  pageSize = 50,
  cursor?: ActivityLogsCursor | null
): Promise<ActivityLogsPage> {
  const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc')];
  if (cursor) constraints.push(startAfter(cursor));
  constraints.push(limit(pageSize));
  const snapshot = await getDocs(query(collection(db, 'activityLogs'), ...constraints));
  return {
    records: snapshot.docs.map(activityFromSnapshot).filter((record): record is ActivityLogRecord => record !== null),
    cursor: snapshot.docs.at(-1) ?? null,
    hasMore: snapshot.size === pageSize
  };
}

export async function fetchRecentActivityLogs(count = 5): Promise<ActivityLogRecord[]> {
  const snapshot = await getDocs(query(collection(db, 'activityLogs'), orderBy('createdAt', 'desc'), limit(count)));
  return snapshot.docs.map(activityFromSnapshot).filter((record): record is ActivityLogRecord => record !== null);
}

export function formatActivityTime(value: number): string {
  return new Date(value).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

export function activityDateKey(value: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function activityActionLabel(action: string): string {
  return action
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, character => character.toUpperCase());
}
