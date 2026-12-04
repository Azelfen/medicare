import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { FirebaseError } from 'firebase/app';
import { Building2, Eye, Pencil, Plus, Search, Stethoscope, UserRound, X } from 'lucide-react';
import { fetchBranchRecords } from './BranchProvide';
import type { BranchRecord } from './BranchProvide';
import { addDoctor, fetchDoctors, updateDoctor } from './doctorstorage';
import type { Doctor, doctorinput } from './doctorstorage';
import './AdminDoctorManagement.css';

type DoctorStatusFilter = 'all' | 'active' | 'inactive';

interface DoctorFormState {
  name: string;
  specialty: string;
  branchId: string;
  active: boolean;
}

function blankDoctor(branchId = ''): DoctorFormState {
  return { name: '', specialty: '', branchId, active: true };
}

const doctorWeekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
const doctorWeekdayLabels: Record<(typeof doctorWeekdays)[number], string> = {
  monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday',
  friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday'
};

function availabilityLines(doctor: Doctor) {
  return doctorWeekdays.flatMap(day => {
    const window = doctor.availabilityWindows[day];
    return window ? [`${doctorWeekdayLabels[day]} · ${window.start}–${window.end}`] : [];
  });
}

function doctorErrorMessage(error: unknown, operation: 'load' | 'save' | 'status') {
  if (error instanceof FirebaseError) {
    if (error.code === 'permission-denied') return 'Firebase denied this operation. Confirm the deployed rules grant doctor management to admins.';
    if (error.code === 'unavailable' || error.code === 'network-request-failed') return 'Firebase is unavailable. Check the connection and try again.';
  }
  if (operation === 'load') return 'Could not load doctors and branches from Firestore. Try again.';
  if (operation === 'status') return 'Could not update this doctor’s status. Try again.';
  return 'Could not save the doctor. Check the values and try again.';
}

function validateDoctor(form: DoctorFormState, branches: BranchRecord[]): string | null {
  if (!form.name.trim() || !form.specialty.trim() || !form.branchId) {
    return 'Complete all doctor fields before saving.';
  }
  if (form.name.trim().length > 100 || form.specialty.trim().length > 100) {
    return 'One or more fields exceed the allowed length.';
  }
  if (!branches.some(branch => branch.id === form.branchId)) return 'Choose an existing clinic branch.';
  return null;
}

export function AdminDoctorManagement() {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<DoctorStatusFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<DoctorFormState>(() => blankDoctor());
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyDoctorId, setBusyDoctorId] = useState<string | null>(null);
  const formRef = useRef<HTMLElement>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [nextDoctors, nextBranches] = await Promise.all([fetchDoctors(), fetchBranchRecords()]);
      setDoctors(nextDoctors);
      setBranches(nextBranches);
      setLoadError('');
      return true;
    } catch (error) {
      setLoadError(doctorErrorMessage(error, 'load'));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);
  const selectDoctor = (id: string | null) => setSelectedId(id);
  useEffect(() => {
    if (formOpen) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [formOpen]);

  const branchNames = useMemo(() => new Map(branches.map(branch => [branch.id, branch.name])), [branches]);
  const visibleDoctors = useMemo(() => {
    const term = search.trim().toLowerCase();
    return doctors.filter(doctor => {
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'active' ? doctor.active : !doctor.active);
      const matchesBranch = branchFilter === 'all' || doctor.branchId === branchFilter;
      const matchesSearch = !term || [doctor.name, doctor.specialty, branchNames.get(doctor.branchId) ?? '']
        .some(value => value.toLowerCase().includes(term));
      return matchesStatus && matchesBranch && matchesSearch;
    });
  }, [branchFilter, branchNames, doctors, search, statusFilter]);

  const selectedDoctor = doctors.find(doctor => doctor.id === selectedId) ?? null;

  const startAdd = () => {
    setEditingId(null);
    setForm(blankDoctor(branches.find(branch => branch.active)?.id ?? branches[0]?.id ?? ''));
    setFormError('');
    setActionError('');
    setNotice('');
    setFormOpen(true);
  };

  const startEdit = (doctor: Doctor) => {
    setEditingId(doctor.id);
    selectDoctor(doctor.id);
    setForm({ name: doctor.name, specialty: doctor.specialty, branchId: doctor.branchId, active: doctor.active });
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
    const validationError = validateDoctor(form, branches);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    const profile = {
      name: form.name.trim(),
      specialty: form.specialty.trim(),
      branchId: form.branchId,
      active: form.active
    };
    setSaving(true);
    try {
      if (editingId) {
        // Updating the profile fields leaves legacy days and availabilityWindows untouched.
        await updateDoctor(editingId, profile);
        setNotice(`${profile.name} was updated.`);
        setSelectedId(editingId);
      } else {
        // Firestore Rules require the legacy string field; new records start empty.
        await addDoctor({ ...profile, days: '' } satisfies doctorinput);
        setNotice(`${profile.name} was added.`);
      }
      closeForm();
      await loadData();
    } catch (error) {
      setFormError(doctorErrorMessage(error, 'save'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (doctor: Doctor) => {
    setBusyDoctorId(doctor.id);
    setActionError('');
    setNotice('');
    try {
      await updateDoctor(doctor.id, { active: !doctor.active });
      setNotice(`${doctor.name} was ${doctor.active ? 'deactivated' : 'activated'}.`);
      await loadData();
    } catch (error) {
      setActionError(doctorErrorMessage(error, 'status'));
    } finally {
      setBusyDoctorId(null);
    }
  };

  return <div className="admin-doctors">
    <div className="admin-doctors-heading">
      <div>
        <h1>Doctor Management</h1>
        <p>Manage doctor profiles, specializations, and branch assignments.</p>
      </div>
      <button type="button" className="admin-doctors-primary" onClick={startAdd}>
        <Plus size={16} aria-hidden="true" /> Add Doctor
      </button>
    </div>

    {notice && <p className="admin-doctors-notice" role="status">{notice}</p>}
    {actionError && <p className="admin-doctors-error" role="alert">{actionError}</p>}

    <section className="admin-doctors-panel" aria-labelledby="doctor-directory-title">
      <div className="admin-doctors-panel-heading">
        <div><h2 id="doctor-directory-title">Doctor Directory</h2><p>Doctor profiles are managed separately from staff accounts.</p></div>
        <span className="admin-doctors-result-count">{loading ? 'Loading…' : `${visibleDoctors.length} of ${doctors.length} doctors`}</span>
      </div>

      <div className="admin-doctors-tools">
        <label className="admin-doctors-search">
          <Search size={16} aria-hidden="true" />
          <span className="admin-doctors-sr-only">Search doctors</span>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, specialty, or branch" />
        </label>
        <label className="admin-doctors-filter-label"><span>Branch</span>
          <select value={branchFilter} onChange={event => setBranchFilter(event.target.value)} aria-label="Filter doctors by branch">
            <option value="all">All branches</option>
            {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.active ? '' : ' (Inactive)'}</option>)}
          </select>
        </label>
        <label className="admin-doctors-filter-label"><span>Status</span>
          <select value={statusFilter} onChange={event => setStatusFilter(event.target.value as DoctorStatusFilter)} aria-label="Filter doctors by status">
            <option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
        </label>
      </div>

      {loadError ? <div className="admin-doctors-state admin-doctors-load-error" role="alert">
        <p>{loadError}</p><button type="button" className="admin-doctors-secondary" onClick={() => void loadData()}>Retry</button>
      </div> : loading ? <div className="admin-doctors-state"><span className="admin-doctors-spinner" /> Loading doctor records…</div>
        : visibleDoctors.length === 0 ? <div className="admin-doctors-state admin-doctors-empty">
          <Stethoscope size={22} aria-hidden="true" />
          <strong>{doctors.length === 0 ? 'No doctors yet' : 'No matching doctors'}</strong>
          <span>{doctors.length === 0 ? 'Add a doctor profile to start managing the directory.' : 'Change the search or filters and try again.'}</span>
        </div> : <div className="admin-doctors-table-wrap">
          <table className="admin-doctors-table">
            <thead><tr><th scope="col">Doctor</th><th scope="col">Specialization</th><th scope="col">Branch</th><th scope="col">Working availability</th><th scope="col">Status</th><th scope="col"><span className="admin-doctors-sr-only">Actions</span></th></tr></thead>
            <tbody>{visibleDoctors.map(doctor => <tr key={doctor.id}>
              <td><span className="admin-doctors-name">{doctor.name}</span></td>
              <td>{doctor.specialty}</td>
              <td>{branchNames.get(doctor.branchId) ?? 'Branch unavailable'}</td>
              <td>{availabilityLines(doctor).length ? availabilityLines(doctor).join(', ') : 'Not configured'}</td>
              <td><span className={`admin-doctors-status ${doctor.active ? 'is-active' : 'is-inactive'}`}>{doctor.active ? 'Active' : 'Inactive'}</span></td>
              <td><div className="admin-doctors-row-actions">
                <button type="button" className="admin-doctors-icon-button" aria-label={`View ${doctor.name} details`} onClick={() => selectDoctor(doctor.id)}><Eye size={15} /></button>
                <button type="button" className="admin-doctors-icon-button" aria-label={`Edit ${doctor.name}`} onClick={() => startEdit(doctor)}><Pencil size={15} /></button>
                <button type="button" className="admin-doctors-status-button" disabled={busyDoctorId === doctor.id} onClick={() => void toggleActive(doctor)}>
                  {busyDoctorId === doctor.id ? 'Saving…' : doctor.active ? 'Deactivate' : 'Activate'}
                </button>
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
    </section>

    {selectedDoctor && <section className="admin-doctors-details" aria-labelledby="doctor-details-title">
      <div className="admin-doctors-details-heading">
        <div><p className="admin-doctors-eyebrow">DOCTOR DETAILS</p><h2 id="doctor-details-title">{selectedDoctor.name}</h2></div>
        <button type="button" className="admin-doctors-icon-button" aria-label="Close doctor details" onClick={() => selectDoctor(null)}><X size={17} /></button>
      </div>
      <div className="admin-doctors-details-grid">
        <div><Stethoscope size={16} aria-hidden="true" /><span><small>Specialization</small><strong>{selectedDoctor.specialty}</strong></span></div>
        <div><Building2 size={16} aria-hidden="true" /><span><small>Assigned branch</small><strong>{branchNames.get(selectedDoctor.branchId) ?? 'Branch unavailable'}</strong></span></div>
        <div><UserRound size={16} aria-hidden="true" /><span><small>Status</small><strong>{selectedDoctor.active ? 'Active' : 'Inactive'}</strong></span></div>
      </div>
      <div className="admin-doctors-availability-panel">
        <h3>Working availability</h3>
        {availabilityLines(selectedDoctor).length === 0
          ? <p>No working windows are configured. This doctor cannot be considered available for booking.</p>
          : <ul>{availabilityLines(selectedDoctor).map(line => <li key={line}>{line}</li>)}</ul>}
        <p>Patient booking checks the selected doctor’s configured availability for the full appointment duration.</p>
      </div>
      <button type="button" className="admin-doctors-secondary" onClick={() => startEdit(selectedDoctor)}>Edit Doctor</button>
    </section>}

    {formOpen && <section className="admin-doctors-form-panel" ref={formRef} aria-labelledby="doctor-form-title">
      <div className="admin-doctors-panel-heading">
        <div><h2 id="doctor-form-title">{editingId ? 'Edit Doctor Profile' : 'Add Doctor Profile'}</h2><p>Update the doctor’s profile and assigned clinic branch.</p></div>
        <button type="button" className="admin-doctors-icon-button" aria-label="Close doctor form" onClick={closeForm}><X size={17} /></button>
      </div>
      <form className="admin-doctors-form" onSubmit={event => void handleSave(event)}>
        <label>Full name and title<input required maxLength={100} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} placeholder="Enter doctor name" /></label>
        <label>Specialization<input required maxLength={100} value={form.specialty} onChange={event => setForm(current => ({ ...current, specialty: event.target.value }))} placeholder="Enter specialty" /></label>
        <label>Assigned branch<select required value={form.branchId} onChange={event => setForm(current => ({ ...current, branchId: event.target.value }))}>
          <option value="" disabled>Select a branch</option>
          {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.active ? '' : ' (Inactive)'}</option>)}
        </select></label>
        <label className="admin-doctors-active-toggle">
          <input type="checkbox" checked={form.active} onChange={event => setForm(current => ({ ...current, active: event.target.checked }))} />
          <span><strong>Doctor is active</strong><small>Active doctors are shown in patient doctor browsing.</small></span>
        </label>
        {formError && <p className="admin-doctors-error form-wide" role="alert">{formError}</p>}
        <div className="admin-doctors-form-actions form-wide">
          <button type="button" className="admin-doctors-secondary" onClick={closeForm} disabled={saving}>Cancel</button>
          <button type="submit" className="admin-doctors-primary" disabled={saving || branches.length === 0}>{saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Doctor'}</button>
        </div>
        {branches.length === 0 && !loading && <p className="admin-doctors-form-hint form-wide">Add a clinic branch before assigning doctors.</p>}
      </form>
    </section>}
  </div>;
}
