import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { collection, doc, getDoc, getDocs, orderBy, query } from 'firebase/firestore';
import { db } from './firebase';
import { commitBranchActivity } from './ActivityRecording';
import type { Branch } from './BranchesData';
import { useAuth } from './AuthContext';

export interface BranchRecord extends Branch {
  order: number;
  active: boolean;
}

export type BranchRecordInput = Omit<BranchRecord, 'id'>;

export async function fetchBranchRecords(): Promise<BranchRecord[]> {
  const snapshot = await getDocs(query(collection(db, 'branches'), orderBy('order')));
  return snapshot.docs.map(item => {
    const data = item.data();
    return {
      id: item.id,
      order: data.order as number,
      name: data.name as string,
      address: data.address as string,
      phone: data.phone as string,
      hours: data.hours as string,
      active: data.active === true
    };
  });
}

async function fetchBranchRecord(branchId: string): Promise<BranchRecord | null> {
  const snapshot = await getDoc(doc(db, 'branches', branchId));
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  return {
    id: snapshot.id,
    order: typeof data.order === 'number' ? data.order : 0,
    name: typeof data.name === 'string' ? data.name : 'Clinic branch',
    address: typeof data.address === 'string' ? data.address : '',
    phone: typeof data.phone === 'string' ? data.phone : '',
    hours: typeof data.hours === 'string' ? data.hours : '',
    active: data.active === true
  };
}

export async function createBranchRecord(input: BranchRecordInput): Promise<string> {
  const reference = doc(collection(db, 'branches'));
  await commitBranchActivity('branch.created', reference.id, input);
  return reference.id;
}

export async function updateBranchRecord(id: string, input: BranchRecordInput): Promise<void> {
  await commitBranchActivity('branch.updated', id, input);
}

interface BranchContextValue {
  branches: Branch[];
  refresh: () => Promise<void>;
}

const BranchContext = createContext<BranchContextValue | null>(null);

export function BranchProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const role = user?.role;
  const staffActive = user?.active;
  const assignedBranchId = user?.branchId;
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      await Promise.resolve();
      if (role === 'staff') {
        if (!staffActive || !assignedBranchId) {
          setBranches([]);
          setError('');
          return;
        }
        const branch = await fetchBranchRecord(assignedBranchId);
        setBranches(branch?.active ? [{ id: branch.id, name: branch.name, address: branch.address, phone: branch.phone, hours: branch.hours }] : []);
        setError('');
        return;
      }
      const records = await fetchBranchRecords();
      setBranches(records.filter(branch => branch.active).map(({ id, name, address, phone, hours }) => ({ id, name, address, phone, hours })));
      setError('');
    } catch {
      setError('Cannot load branches. Check your internet connection and the Firebase setup.');
    }
  }, [assignedBranchId, role, staffActive]);

  useEffect(() => {
    let current = true;
    const branchRecords = role === 'staff'
      ? (!staffActive || !assignedBranchId
        ? Promise.resolve([] as BranchRecord[])
        : fetchBranchRecord(assignedBranchId).then(branch => branch?.active ? [branch] : []))
      : fetchBranchRecords().then(records => records.filter(branch => branch.active));

    branchRecords.then(records => {
      if (!current) return;
      setBranches(records.map(({ id, name, address, phone, hours }) => ({ id, name, address, phone, hours })));
      setError('');
    }).catch(() => {
      if (!current) return;
      setError('Cannot load branches. Check your internet connection and the Firebase setup.');
    });

    return () => { current = false; };
  }, [assignedBranchId, role, staffActive]);

  if (!branches) {
    return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', textAlign: 'center', padding: 24 }}>
        {error ? <div>
            <p>{error}</p>
            <button type="button" onClick={() => void refresh()}>Try Again</button>
          </div> : <p>Loading MediCare…</p>}
      </div>;
  }

  const visibleBranches = user?.role === 'staff'
    ? (branches ?? []).filter(branch => branch.id === user.branchId)
    : branches;

  return <BranchContext.Provider value={{ branches: visibleBranches, refresh }}>{children}</BranchContext.Provider>;
}

export function useBranches() {
  const context = useContext(BranchContext);
  if (!context) throw new Error('useBranches must be used inside BranchProvider');
  return context;
}
