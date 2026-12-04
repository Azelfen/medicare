import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { FirebaseError } from 'firebase/app';
import { Building2, Clock3, Eye, MapPin, Pencil, Phone, Plus, Power, Search, X } from 'lucide-react';
import { createBranchRecord, fetchBranchRecords, updateBranchRecord } from './BranchProvide';
import type { BranchRecord, BranchRecordInput } from './BranchProvide';
import { useBranches } from './BranchProvide';
import './AdminBranchManagement.css';

type BranchFilter = 'all' | 'active' | 'inactive';

interface BranchFormState {
  name: string;
  address: string;
  phone: string;
  hours: string;
  active: boolean;
}

function emptyForm(): BranchFormState {
  return { name: '', address: '', phone: '', hours: '', active: true };
}

function branchErrorMessage(error: unknown, action: 'load' | 'save' | 'status') {
  if (error instanceof FirebaseError) {
    if (error.code === 'permission-denied') return 'You do not have permission to make this change. Contact a system administrator.';
    if (error.code === 'unavailable' || error.code === 'network-request-failed') return 'The connection is unavailable. Check your internet connection and try again.';
  }
  if (action === 'load') return 'Could not load the clinic branches. Please try again.';
  if (action === 'status') return 'Could not update the branch status. Try again.';
  return 'Could not save the branch. Check the values and try again.';
}

function validateBranch(
  form: BranchFormState,
  branches: BranchRecord[],
  editingId: string | null
): string | null {
  const name = form.name.trim();
  const address = form.address.trim();
  const phone = form.phone.trim();
  const hours = form.hours.trim();
  const digits = phone.replace(/\D/g, '');

  if (!name || !address || !phone || !hours) return 'Complete all required branch details before saving.';
  if (name.length > 100 || address.length > 250 || phone.length > 40 || hours.length > 120) return 'One or more fields exceed the allowed length.';
  if (digits.length < 10 || digits.length > 15) return 'Enter a contact number with 10 to 15 digits.';
  if (branches.some(branch => branch.id !== editingId && branch.name.trim().toLowerCase() === name.toLowerCase())) {
    return 'A branch with this name already exists.';
  }
  return null;
}

export function AdminBranchManagement() {
  const { refresh: refreshPatientBranches } = useBranches();
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<BranchFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<BranchFormState>(() => emptyForm());
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyBranchId, setBusyBranchId] = useState<string | null>(null);
  const formRef = useRef<HTMLElement>(null);

  const loadBranches = useCallback(async () => {
    setLoading(true);
    try {
      setBranches(await fetchBranchRecords());
      setLoadError('');
      return true;
    } catch (error) {
      setLoadError(branchErrorMessage(error, 'load'));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadBranches(); }, [loadBranches]);

  useEffect(() => {
    if (formOpen) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [formOpen]);

  const counts = useMemo(() => ({
    total: branches.length,
    active: branches.filter(branch => branch.active).length,
    inactive: branches.filter(branch => !branch.active).length
  }), [branches]);

  const filteredBranches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return branches.filter(branch => {
      const matchesStatus = filter === 'all' || (filter === 'active' ? branch.active : !branch.active);
      const matchesSearch = !term || [branch.name, branch.address, branch.phone, branch.hours]
        .some(value => value.toLowerCase().includes(term));
      return matchesStatus && matchesSearch;
    });
  }, [branches, filter, search]);

  const selectedBranch = branches.find(branch => branch.id === selectedId) ?? null;

  const startAdd = () => {
    setEditingId(null);
    setForm(emptyForm());
    setFormError('');
    setActionError('');
    setNotice('');
    setFormOpen(true);
  };

  const startEdit = (branch: BranchRecord) => {
    setEditingId(branch.id);
    setSelectedId(branch.id);
    setForm({
      name: branch.name,
      address: branch.address,
      phone: branch.phone,
      hours: branch.hours,
      active: branch.active
    });
    setFormError('');
    setActionError('');
    setNotice('');
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setFormError('');
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError('');
    setActionError('');
    setNotice('');
    const validationError = validateBranch(form, branches, editingId);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    const input: BranchRecordInput = {
      // The existing collection and branch directory use `order` for sorting.
      // Keep it out of the form and preserve it on edits; assign new branches
      // the next value so the established ordering remains stable.
      order: editingId
        ? branches.find(branch => branch.id === editingId)?.order ?? 0
        : Math.max(0, ...branches.map(branch => Number.isFinite(branch.order) ? branch.order : 0)) + 1,
      name: form.name.trim(),
      address: form.address.trim(),
      phone: form.phone.trim(),
      hours: form.hours.trim(),
      active: form.active
    };

    setSaving(true);
    try {
      if (editingId) {
        await updateBranchRecord(editingId, input);
        setNotice(`${input.name} was updated.`);
        setSelectedId(editingId);
      } else {
        const id = await createBranchRecord(input);
        setNotice(`${input.name} was added.`);
        setSelectedId(id);
      }
      closeForm();
      await Promise.all([loadBranches(), refreshPatientBranches()]);
    } catch (error) {
      setFormError(branchErrorMessage(error, 'save'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (branch: BranchRecord) => {
    setBusyBranchId(branch.id);
    setActionError('');
    setNotice('');
    try {
      const input: BranchRecordInput = {
        order: branch.order,
        name: branch.name,
        address: branch.address,
        phone: branch.phone,
        hours: branch.hours,
        active: !branch.active
      };
      await updateBranchRecord(branch.id, input);
      setNotice(`${branch.name} was ${input.active ? 'activated' : 'deactivated'}.`);
      await Promise.all([loadBranches(), refreshPatientBranches()]);
    } catch (error) {
      setActionError(branchErrorMessage(error, 'status'));
    } finally {
      setBusyBranchId(null);
    }
  };

  return <div className="admin-branches">
    <div className="admin-branches-heading">
      <div>
        <h1>Clinic Branches</h1>
        <p>Manage clinic locations, contact details, and branch status.</p>
      </div>
      <button type="button" className="admin-branches-primary" onClick={startAdd}>
        <Plus size={16} aria-hidden="true" /> Add Branch
      </button>
    </div>

    <section className="admin-branches-stats" aria-label="Branch totals">
      <article className="admin-branches-stat">
        <span className="admin-branches-stat-icon"><Building2 size={18} /></span>
        <div><span>Total branches</span><strong>{loading ? '—' : counts.total}</strong></div>
      </article>
      <article className="admin-branches-stat">
        <span className="admin-branches-stat-icon is-active"><Power size={18} /></span>
        <div><span>Active</span><strong>{loading ? '—' : counts.active}</strong></div>
      </article>
      <article className="admin-branches-stat">
        <span className="admin-branches-stat-icon is-inactive"><Power size={18} /></span>
        <div><span>Inactive</span><strong>{loading ? '—' : counts.inactive}</strong></div>
      </article>
    </section>

    {notice && <p className="admin-branches-notice" role="status">{notice}</p>}
    {actionError && <p className="admin-branches-error" role="alert">{actionError}</p>}

    <section className="admin-branches-panel" aria-labelledby="branch-list-title">
      <div className="admin-branches-panel-heading">
        <div>
          <h2 id="branch-list-title">Branch Directory</h2>
          <p>Review branch contact details, schedule descriptions, and status.</p>
        </div>
        <span className="admin-branches-result-count">{loading ? 'Loading…' : `${filteredBranches.length} of ${counts.total}`}</span>
      </div>

      <div className="admin-branches-tools">
        <label className="admin-branches-search">
          <Search size={16} aria-hidden="true" />
          <span className="admin-branches-sr-only">Search branches</span>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, address, contact, or schedule" />
        </label>
        <label className="admin-branches-filter-label">
          <span>Status</span>
          <select value={filter} onChange={event => setFilter(event.target.value as BranchFilter)} aria-label="Filter branches by status">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </label>
      </div>

      {loadError ? <div className="admin-branches-state admin-branches-load-error" role="alert">
        <p>{loadError}</p>
        <button type="button" className="admin-branches-secondary" onClick={() => void loadBranches()}>Retry</button>
      </div> : loading ? <div className="admin-branches-state"><span className="admin-branches-spinner" /> Loading branches…</div>
        : filteredBranches.length === 0 ? <div className="admin-branches-state admin-branches-empty">
          <Building2 size={22} aria-hidden="true" />
          <strong>{branches.length === 0 ? 'No branches yet' : 'No matching branches'}</strong>
          <span>{branches.length === 0 ? 'Add the first clinic branch to start managing locations.' : 'Change the search or status filter and try again.'}</span>
        </div> : <div className="admin-branches-table-wrap">
          <table className="admin-branches-table">
            <thead><tr>
              <th scope="col">Branch</th>
              <th scope="col">Address</th>
              <th scope="col">Contact</th>
              <th scope="col">Schedule Description</th>
              <th scope="col">Status</th>
              <th scope="col"><span className="admin-branches-sr-only">Actions</span></th>
            </tr></thead>
            <tbody>{filteredBranches.map(branch => <tr key={branch.id}>
              <td><strong className="admin-branches-name">{branch.name}</strong></td>
              <td className="admin-branches-address">{branch.address}</td>
              <td>{branch.phone}</td>
              <td>{branch.hours}</td>
              <td><span className={`admin-branches-status ${branch.active ? 'is-active' : 'is-inactive'}`}>{branch.active ? 'Active' : 'Inactive'}</span></td>
              <td><div className="admin-branches-row-actions">
                <button type="button" className="admin-branches-icon-button" aria-label={`View ${branch.name} details`} onClick={() => setSelectedId(branch.id)}><Eye size={15} /></button>
                <button type="button" className="admin-branches-icon-button" aria-label={`Edit ${branch.name}`} onClick={() => startEdit(branch)}><Pencil size={15} /></button>
                <button type="button" className="admin-branches-status-button" disabled={busyBranchId === branch.id} onClick={() => void toggleActive(branch)}>
                  {busyBranchId === branch.id ? 'Saving…' : branch.active ? 'Deactivate' : 'Activate'}
                </button>
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
    </section>

    {selectedBranch && <section className="admin-branches-details" aria-labelledby="branch-details-title">
      <div className="admin-branches-details-heading">
        <div><p className="admin-branches-eyebrow">BRANCH DETAILS</p><h2 id="branch-details-title">{selectedBranch.name}</h2></div>
        <button type="button" className="admin-branches-icon-button" aria-label="Close branch details" onClick={() => setSelectedId(null)}><X size={17} /></button>
      </div>
      <div className="admin-branches-details-grid">
        <div><MapPin size={16} aria-hidden="true" /><span><small>Complete address</small><strong>{selectedBranch.address}</strong></span></div>
        <div><Phone size={16} aria-hidden="true" /><span><small>Contact number</small><strong>{selectedBranch.phone}</strong></span></div>
        <div><Clock3 size={16} aria-hidden="true" /><span><small>Schedule description</small><strong>{selectedBranch.hours}</strong></span></div>
        <div><Building2 size={16} aria-hidden="true" /><span><small>Branch status</small><strong>{selectedBranch.active ? 'Active' : 'Inactive'}</strong></span></div>
      </div>
      <button type="button" className="admin-branches-secondary" onClick={() => startEdit(selectedBranch)}>Edit Branch</button>
    </section>}

    {formOpen && <section className="admin-branches-form-panel" ref={formRef} aria-labelledby="branch-form-title">
      <div className="admin-branches-panel-heading">
        <div><h2 id="branch-form-title">{editingId ? 'Edit Branch' : 'Add Branch'}</h2><p>Enter the branch contact and schedule information.</p></div>
        <button type="button" className="admin-branches-icon-button" aria-label="Close branch form" onClick={closeForm}><X size={17} /></button>
      </div>
      <form className="admin-branches-form" onSubmit={event => void handleSave(event)}>
        <label className="field-wide">Branch name<input required maxLength={100} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} placeholder="Enter branch name" /></label>
        <label>Contact number<input required type="tel" maxLength={40} value={form.phone} onChange={event => setForm(current => ({ ...current, phone: event.target.value }))} placeholder="Enter contact number" /></label>
        <label className="field-wide">Complete address<input required maxLength={250} value={form.address} onChange={event => setForm(current => ({ ...current, address: event.target.value }))} placeholder="Street, city, province" /></label>
        <label className="field-wide">Schedule Description<input required maxLength={120} value={form.hours} onChange={event => setForm(current => ({ ...current, hours: event.target.value }))} placeholder="Enter a short schedule description" /><small>Use this field for a brief reference. Manage bookable hours in Schedule Management.</small></label>
        <label className="admin-branches-active-toggle">
          <input type="checkbox" checked={form.active} onChange={event => setForm(current => ({ ...current, active: event.target.checked }))} />
          <span><strong>Branch is active</strong><small>Active branches appear in the patient booking and branch pages.</small></span>
        </label>
        {formError && <p className="admin-branches-error field-wide" role="alert">{formError}</p>}
        <div className="admin-branches-form-actions field-wide">
          <button type="button" className="admin-branches-secondary" onClick={closeForm} disabled={saving}>Cancel</button>
          <button type="submit" className="admin-branches-primary" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Branch'}</button>
        </div>
      </form>
    </section>}
  </div>;
}
