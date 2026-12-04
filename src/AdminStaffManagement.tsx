import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { FirebaseError } from 'firebase/app';
import { Timestamp, collection, doc, getDocs, query, serverTimestamp, writeBatch, where } from 'firebase/firestore';
import { Eye, Pencil, Plus, Search, UsersRound, X } from 'lucide-react';
import { db } from './firebase';
import { prepareAdminActivity } from './ActivityRecording';
import { fetchBranchRecords } from './BranchProvide';
import type { BranchRecord } from './BranchProvide';
import './AdminStaffManagement.css';

type ActiveFilter = 'all' | 'active' | 'inactive';
type EditorMode = 'create' | 'edit' | null;

interface StaffRecord {
  uid: string;
  name: string;
  email: string;
  phone: string;
  branchId: string;
  branchActive: boolean;
  active: boolean;
  provisioningId: string;
  provisioningStatus: string;
  createdAt: Date | null;
}

interface StaffForm {
  uid: string;
  provisioningId: string;
  name: string;
  email: string;
  phone: string;
  branchId: string;
}

const emptyForm: StaffForm = { uid: '', provisioningId: '', name: '', email: '', phone: '', branchId: '' };

function staffError(error: unknown) {
  if (error instanceof FirebaseError && error.code === 'permission-denied') {
    return 'You do not have permission to make this change. Contact a system administrator.';
  }
  if (error instanceof FirebaseError && (error.code === 'unavailable' || error.code === 'network-request-failed')) {
    return 'The connection is unavailable. Check your internet connection and try again.';
  }
  if (error instanceof FirebaseError && error.code === 'already-exists') return 'A Staff profile already exists for this account. Refresh the directory and review it before retrying.';
  return 'Could not complete the Staff update. Please try again.';
}

function readStaffRecord(id: string, data: Record<string, unknown>, branchActive: boolean): StaffRecord {
  return {
    uid: id,
    name: typeof data.name === 'string' ? data.name : 'Name unavailable',
    email: typeof data.email === 'string' ? data.email : 'Email unavailable',
    phone: typeof data.phone === 'string' ? data.phone : '',
    branchId: typeof data.branchId === 'string' ? data.branchId : '',
    branchActive,
    active: data.active === true,
    provisioningId: typeof data.provisioningId === 'string' ? data.provisioningId : '',
    provisioningStatus: typeof data.provisioningStatus === 'string' ? data.provisioningStatus : 'unknown',
    createdAt: data.createdAt instanceof Timestamp ? data.createdAt.toDate() : null
  };
}

function hasProfileAccess(member: StaffRecord) {
  return member.active && member.provisioningStatus === 'complete' && member.branchActive;
}

function activationIssue(member: StaffRecord, branches: BranchRecord[]) {
  const branch = branches.find(item => item.id === member.branchId);
  if (!branch) return 'Choose an existing branch before activating access.';
  if (!branch.active) return 'This Staff member must be assigned to an active branch before access can be activated.';
  if (!member.name.trim() || member.name === 'Name unavailable') return 'Add a valid Staff name before activating access.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email)) return 'Add a valid email address before activating access.';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(member.uid)) return 'This Staff account reference is invalid.';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(member.provisioningId)) {
    return 'This Staff profile is incomplete and cannot be activated yet.';
  }
  return '';
}

function formatCreatedDate(date: Date | null) {
  if (!date || Number.isNaN(date.getTime())) return 'Unavailable';
  return new Intl.DateTimeFormat('en-PH', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Manila'
  }).format(date);
}

function validateProfileForm(form: StaffForm, branches: BranchRecord[], mode: Exclude<EditorMode, null>, currentBranchId = '') {
  const name = form.name.trim();
  const email = form.email.trim().toLowerCase();
  const phone = form.phone.replace(/\D/g, '');
  const branch = branches.find(item => item.id === form.branchId);
  if (!name || name.length > 120) return 'Enter a name between 1 and 120 characters.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return 'Enter a valid email address.';
  if (phone && (phone.length < 10 || phone.length > 11)) return 'Contact number must contain 10 or 11 digits.';
  if (!branch || (!branch.active && !(mode === 'edit' && form.branchId === currentBranchId))) return 'Choose an existing active branch.';
  if (mode === 'create') {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(form.uid.trim())) return 'Enter a valid Staff account ID.';
  }
  return '';
}

export function AdminStaffManagement() {
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [operationMessage, setOperationMessage] = useState('');
  const [operationError, setOperationError] = useState('');
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('all');
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<EditorMode>(null);
  const [form, setForm] = useState<StaffForm>(emptyForm);
  const [formError, setFormError] = useState('');

  const fetchDirectory = useCallback(async () => {
    // Keep the role filter in the request; Firestore rules are not filters.
    const [staffSnapshot, branchRecords] = await Promise.all([
      getDocs(query(collection(db, 'users'), where('role', '==', 'staff'))),
      fetchBranchRecords()
    ]);
    const branchById = new Map(branchRecords.map(branch => [branch.id, branch]));
    const records = staffSnapshot.docs
      .filter(profile => profile.data().role === 'staff')
      .map(profile => {
        const member = readStaffRecord(profile.id, profile.data(), branchById.get(String(profile.data().branchId ?? ''))?.active === true);
        return member;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return { records, branchRecords };
  }, []);

  const loadDirectory = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setLoadError('');
    try {
      const { records, branchRecords } = await fetchDirectory();
      setStaff(records);
      setBranches(branchRecords);
    } catch (error) {
      setLoadError(staffError(error));
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [fetchDirectory]);

  useEffect(() => {
    let current = true;
    void fetchDirectory().then(({ records, branchRecords }) => {
      if (!current) return;
      setStaff(records);
      setBranches(branchRecords);
    }).catch(error => {
      if (current) setLoadError(staffError(error));
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [fetchDirectory]);

  const branchNames = useMemo(() => new Map(branches.map(branch => [branch.id, branch.name])), [branches]);
  const counts = useMemo(() => ({
    total: staff.length,
    active: staff.filter(hasProfileAccess).length,
    inactive: staff.filter(member => !hasProfileAccess(member)).length
  }), [staff]);
  const filteredStaff = useMemo(() => {
    const term = search.trim().toLowerCase();
    return staff.filter(member => {
      const accessActive = hasProfileAccess(member);
      const statusMatches = activeFilter === 'all' || (activeFilter === 'active' ? accessActive : !accessActive);
      const branchMatches = branchFilter === 'all' || member.branchId === branchFilter;
      const branchName = branchNames.get(member.branchId) ?? '';
      const searchMatches = !term || [member.name, member.email, member.phone, branchName, member.provisioningStatus]
        .some(value => value.toLowerCase().includes(term));
      return statusMatches && branchMatches && searchMatches;
    });
  }, [activeFilter, branchFilter, branchNames, search, staff]);
  const selectedStaff = staff.find(member => member.uid === selectedUid) ?? null;

  const openCreate = () => {
    setOperationMessage('');
    setOperationError('');
    setFormError('');
    setForm({ ...emptyForm, branchId: branches.find(branch => branch.active)?.id ?? '' });
    setEditorMode('create');
    setSelectedUid(null);
  };

  const openEdit = (member: StaffRecord) => {
    setOperationMessage('');
    setOperationError('');
    setFormError('');
    setForm({ uid: member.uid, provisioningId: member.provisioningId, name: member.name, email: member.email, phone: member.phone, branchId: member.branchId });
    setEditorMode('edit');
  };

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editorMode) return;
    const validationError = validateProfileForm(form, branches, editorMode, selectedStaff?.branchId ?? '');
    if (validationError) { setFormError(validationError); return; }

    setSaving(true);
    setFormError('');
    setOperationError('');
    setOperationMessage('');
    const name = form.name.trim();
    const phone = form.phone.replace(/\D/g, '');
    const provisioningId = editorMode === 'create' ? crypto.randomUUID() : form.provisioningId.trim();
    try {
      if (editorMode === 'create') {
        const uid = form.uid.trim();
        const branchName = branches.find(branch => branch.id === form.branchId)?.name ?? null;
        const activity = await prepareAdminActivity({
          action: 'staff.created', targetType: 'staff', targetId: uid,
          targetName: name, branchId: form.branchId, branchName
        });
        const batch = writeBatch(db);
        batch.set(doc(db, 'users', uid), {
          name,
          email: form.email.trim().toLowerCase(),
          ...(phone ? { phone } : {}),
          role: 'staff',
          branchId: form.branchId,
          active: false,
          provisioningId,
          provisioningStatus: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lastActivityId: activity.activityId
        });
        batch.set(activity.activityRef, activity.record);
        await batch.commit();
        setSelectedUid(uid);
        setOperationMessage('Staff member added with access inactive. Review the profile and assigned branch before activating access.');
      } else {
        const branchName = branches.find(branch => branch.id === form.branchId)?.name ?? null;
        const action = selectedStaff?.branchId !== form.branchId ? 'staff.branchTransferred' : 'staff.profileUpdated';
        const activity = await prepareAdminActivity({
          action, targetType: 'staff', targetId: form.uid,
          targetName: name, branchId: form.branchId, branchName
        });
        const batch = writeBatch(db);
        batch.update(doc(db, 'users', form.uid), {
          name,
          phone,
          branchId: form.branchId,
          updatedAt: serverTimestamp(),
          lastActivityId: activity.activityId
        });
        batch.set(activity.activityRef, activity.record);
        await batch.commit();
        setSelectedUid(form.uid);
        setOperationMessage('Staff profile saved. Access follows the assigned branch.');
      }
      setEditorMode(null);
      setForm(emptyForm);
        await loadDirectory(false);
    } catch (error) {
      setFormError(staffError(error));
    } finally {
      setSaving(false);
    }
  };

  const setProfileActive = async (member: StaffRecord, active: boolean) => {
    if (active) {
      const issue = activationIssue(member, branches);
      if (issue) {
        setOperationError(issue);
        return;
      }
      if (!window.confirm(`Activate Staff access for ${member.name}? Confirm their sign-in is ready and the profile and assigned branch have been reviewed.`)) return;
    }

    setSaving(true);
    setOperationError('');
    setOperationMessage('');
    try {
      const branchName = branches.find(branch => branch.id === member.branchId)?.name ?? null;
      const activity = await prepareAdminActivity({
        action: active ? 'staff.activated' : 'staff.deactivated',
        targetType: 'staff', targetId: member.uid, targetName: member.name,
        branchId: member.branchId, branchName
      });
      const batch = writeBatch(db);
      if (active) {
        batch.update(doc(db, 'users', member.uid), {
          active: true,
          provisioningStatus: 'complete',
          updatedAt: serverTimestamp(),
          lastActivityId: activity.activityId
        });
        setOperationMessage('Staff access is active for the assigned branch.');
      } else {
        batch.update(doc(db, 'users', member.uid), {
          active: false,
          updatedAt: serverTimestamp(),
          lastActivityId: activity.activityId
        });
        setOperationMessage('Staff access has been deactivated. Protected Staff features are now unavailable.');
      }
      batch.set(activity.activityRef, activity.record);
      await batch.commit();
      await loadDirectory(false);
    } catch (error) {
      setOperationError(staffError(error));
    } finally {
      setSaving(false);
    }
  };

  return <div className="admin-staff">
    <div className="admin-staff-heading">
      <div>
        <h1>Staff Management</h1>
        <p>Manage Staff profiles, access, and branch assignments.</p>
      </div>
      <div className="admin-staff-heading-actions">
        <button type="button" className="admin-staff-secondary" onClick={() => void loadDirectory()} disabled={saving || loading}>Refresh</button>
        <button type="button" className="admin-staff-primary" onClick={openCreate} disabled={saving || loading}>
        <Plus size={15} /> Add Staff
        </button>
      </div>
    </div>

    {operationMessage && <p className="admin-staff-feedback is-success" role="status">{operationMessage}</p>}
    {operationError && <p className="admin-staff-feedback is-error" role="alert">{operationError}</p>}

    <section className="admin-staff-stats" aria-label="Staff totals">
      <article className="admin-staff-stat"><span className="admin-staff-stat-icon"><UsersRound size={18} /></span><div><span>Total staff</span><strong>{loading ? '—' : counts.total}</strong></div></article>
      <article className="admin-staff-stat"><span className="admin-staff-stat-icon is-active"><UsersRound size={18} /></span><div><span>Active profiles</span><strong>{loading ? '—' : counts.active}</strong></div></article>
      <article className="admin-staff-stat"><span className="admin-staff-stat-icon is-inactive"><UsersRound size={18} /></span><div><span>Inactive profiles</span><strong>{loading ? '—' : counts.inactive}</strong></div></article>
    </section>

    {editorMode && <section className="admin-staff-editor" aria-labelledby="admin-staff-editor-title">
      <div className="admin-staff-details-heading"><div><p className="admin-staff-eyebrow">{editorMode === 'create' ? 'NEW STAFF MEMBER' : 'EDIT STAFF MEMBER'}</p><h2 id="admin-staff-editor-title">{editorMode === 'create' ? 'Add Staff' : 'Edit Staff'}</h2></div><button type="button" className="admin-staff-close" aria-label="Close Staff form" onClick={() => setEditorMode(null)}><X size={17} /></button></div>
      <form className="admin-staff-form" onSubmit={saveProfile}>
        {editorMode === 'create' && <>
          <label><span>Staff account ID</span><input required maxLength={128} value={form.uid} onChange={event => setForm(current => ({ ...current, uid: event.target.value }))} /></label>
        </>}
        <label><span>Staff name</span><input required maxLength={120} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label>
        <label><span>Email address</span><input type="email" required disabled={editorMode === 'edit'} value={form.email} onChange={event => setForm(current => ({ ...current, email: event.target.value }))} /></label>
        <label><span>Contact number</span><input inputMode="numeric" maxLength={14} value={form.phone} onChange={event => setForm(current => ({ ...current, phone: event.target.value }))} placeholder="Optional" /></label>
        <label><span>Assigned branch</span><select required value={form.branchId} onChange={event => setForm(current => ({ ...current, branchId: event.target.value }))}><option value="">Select an active branch</option>{branches.filter(branch => branch.active || (editorMode === 'edit' && branch.id === form.branchId)).map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.active ? '' : ' (inactive assignment)'}</option>)}</select></label>
        {formError && <p className="admin-staff-form-error" role="alert">{formError}</p>}
        <div className="admin-staff-form-actions"><button type="button" className="admin-staff-secondary" onClick={() => setEditorMode(null)} disabled={saving}>Cancel</button><button type="submit" className="admin-staff-primary" disabled={saving}>{saving ? 'Saving…' : editorMode === 'create' ? 'Create inactive profile' : 'Save profile'}</button></div>
      </form>
    </section>}

    <section className="admin-staff-panel" aria-labelledby="admin-staff-directory-title">
      <div className="admin-staff-panel-heading">
        <div><h2 id="admin-staff-directory-title">Staff Directory</h2><p>Review Staff contact details, access status, and assigned branches.</p></div>
        <span className="admin-staff-result-count">{loading ? 'Loading…' : `${filteredStaff.length} of ${counts.total}`}</span>
      </div>
      <div className="admin-staff-tools">
        <label className="admin-staff-search"><Search size={16} aria-hidden="true" /><span className="admin-staff-sr-only">Search Staff</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, email, contact, or branch" /></label>
        <label className="admin-staff-filter-label"><span>Branch</span><select value={branchFilter} onChange={event => setBranchFilter(event.target.value)}><option value="all">All branches</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.active ? '' : ' (inactive)'}</option>)}</select></label>
        <label className="admin-staff-filter-label"><span>Profile status</span><select value={activeFilter} onChange={event => setActiveFilter(event.target.value as ActiveFilter)}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
      </div>
      {loadError ? <div className="admin-staff-state is-error" role="alert"><p>{loadError}</p><button type="button" className="admin-staff-secondary" onClick={() => void loadDirectory()}>Retry</button></div>
        : loading ? <div className="admin-staff-state"><span className="admin-staff-spinner" /> Loading Staff profiles…</div>
          : filteredStaff.length === 0 ? <div className="admin-staff-state is-empty"><UsersRound size={23} aria-hidden="true" /><strong>{staff.length === 0 ? 'No Staff members found' : 'No matching Staff members'}</strong><span>{staff.length === 0 ? 'Add a Staff member to begin managing branch access.' : 'Adjust your search or filters and try again.'}</span></div>
            : <div className="admin-staff-table-wrap"><table className="admin-staff-table">
              <thead><tr><th scope="col">Staff member</th><th scope="col">Contact</th><th scope="col">Assigned branch</th><th scope="col">Access status</th><th scope="col">Created</th><th scope="col"><span className="admin-staff-sr-only">Actions</span></th></tr></thead>
              <tbody>{filteredStaff.map(member => <tr key={member.uid}>
                <td><span className="admin-staff-person"><span className="admin-staff-avatar" aria-hidden="true">{member.name.charAt(0).toUpperCase()}</span><span><strong>{member.name}</strong><small>{member.email}</small></span></span></td>
                <td>{member.phone || 'Not provided'}</td><td>{branchNames.get(member.branchId) ?? (member.branchId ? 'Branch unavailable' : 'Unassigned')}</td>
                <td><span className={`admin-staff-badge ${hasProfileAccess(member) ? 'is-active' : 'is-inactive'}`}>{hasProfileAccess(member) ? 'Active' : 'Inactive'}</span></td>
                <td>{formatCreatedDate(member.createdAt)}</td>
                <td><button type="button" className="admin-staff-view" onClick={() => { setSelectedUid(member.uid); setEditorMode(null); }} aria-label={`View details for ${member.name}`}><Eye size={15} /> Details</button></td>
              </tr>)}</tbody>
            </table></div>}
    </section>

    {selectedStaff && <section className="admin-staff-details" aria-labelledby="admin-staff-details-title">
      <div className="admin-staff-details-heading"><div><p className="admin-staff-eyebrow">STAFF PROFILE</p><h2 id="admin-staff-details-title">{selectedStaff.name}</h2></div><div className="admin-staff-detail-actions"><button type="button" className="admin-staff-secondary" onClick={() => openEdit(selectedStaff)}><Pencil size={14} /> Edit</button><button type="button" className="admin-staff-close" aria-label="Close Staff details" onClick={() => setSelectedUid(null)}><X size={17} /></button></div></div>
      <dl className="admin-staff-details-grid"><div><dt>Email address</dt><dd>{selectedStaff.email}</dd></div><div><dt>Contact number</dt><dd>{selectedStaff.phone || 'Not provided'}</dd></div><div><dt>Assigned branch</dt><dd>{branchNames.get(selectedStaff.branchId) ?? (selectedStaff.branchId ? 'Branch unavailable' : 'Unassigned')}</dd></div><div><dt>Access status</dt><dd>{hasProfileAccess(selectedStaff) ? 'Active' : 'Inactive'}</dd></div><div><dt>Created date</dt><dd>{formatCreatedDate(selectedStaff.createdAt)}</dd></div></dl>
      <div className="admin-staff-lifecycle"><div><strong>Staff access</strong><span>Access is available only while this profile is active and complete and its assigned branch is active.</span></div>
        <div className="admin-staff-lifecycle-actions">
          {selectedStaff.active && <button type="button" className="admin-staff-secondary is-danger" disabled={saving} onClick={() => void setProfileActive(selectedStaff, false)}>{saving ? 'Saving…' : 'Deactivate access'}</button>}
          {!hasProfileAccess(selectedStaff) && <button type="button" className="admin-staff-primary" disabled={saving || Boolean(activationIssue(selectedStaff, branches))} onClick={() => void setProfileActive(selectedStaff, true)}>{saving ? 'Saving…' : 'Activate access'}</button>}
        </div>
      </div>
    </section>}
  </div>;
}
