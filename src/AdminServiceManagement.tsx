import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { FirebaseError } from 'firebase/app';
import { Check, ClipboardList, Pencil, Plus, Search, X } from 'lucide-react';
import { fetchBranchRecords } from './BranchProvide';
import type { BranchRecord } from './BranchProvide';
import { fetchDoctors } from './doctorstorage';
import type { Doctor } from './doctorstorage';
import { fetchServices, MAX_SERVICE_BRANCH_ASSIGNMENTS, saveService } from './ServiceStore';
import type { ClinicService, ServiceBranchAssignment, ServiceInput } from './ServiceStore';
import './AdminServiceManagement.css';

type ServiceStatusFilter = 'all' | 'active' | 'inactive';

interface AssignmentForm {
  enabled: boolean;
  doctorIds: string[];
}

interface ServiceForm {
  name: string;
  description: string;
  durationMinutes: string;
  requirements: string;
  active: boolean;
  assignments: Record<string, AssignmentForm>;
}

function emptyService(branches: BranchRecord[]): ServiceForm {
  return {
    name: '',
    description: '',
    durationMinutes: '30',
    requirements: '',
    active: true,
    assignments: Object.fromEntries(branches.map(branch => [branch.id, { enabled: false, doctorIds: [] }]))
  };
}

function toForm(service: ClinicService, branches: BranchRecord[]): ServiceForm {
  const assignments: Record<string, AssignmentForm> = Object.fromEntries(branches.map(branch => [branch.id, { enabled: false, doctorIds: [] }]));
  service.branchAssignments.forEach(assignment => {
    assignments[assignment.branchId] = { enabled: assignment.enabled, doctorIds: [...assignment.doctorIds] };
  });
  return {
    name: service.name,
    description: service.description,
    durationMinutes: String(service.durationMinutes),
    requirements: service.requirements,
    active: service.active,
    assignments
  };
}

function serviceErrorMessage(error: unknown, loading = false) {
  if (error instanceof FirebaseError && error.code === 'permission-denied') {
    return 'Firebase denied this operation. Confirm the local or deployed rules allow admin service management.';
  }
  if (error instanceof FirebaseError && (error.code === 'unavailable' || error.code === 'network-request-failed')) {
    return 'Firebase is unavailable. Check the connection and try again.';
  }
  return loading ? 'Could not load services, branches, or doctors from Firestore. Try again.' : 'Could not save the service. Check the values and try again.';
}

function branchAssignment(service: ClinicService, branchId: string) {
  return service.branchAssignments.find(assignment => assignment.branchId === branchId && assignment.enabled);
}

export function AdminServiceManagement() {
  const [services, setServices] = useState<ClinicService[]>([]);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ServiceStatusFilter>('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ServiceForm>(() => emptyService([]));
  const [saving, setSaving] = useState(false);
  const [busyServiceId, setBusyServiceId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [nextServices, nextBranches, nextDoctors] = await Promise.all([fetchServices(), fetchBranchRecords(), fetchDoctors()]);
      setServices(nextServices);
      setBranches(nextBranches);
      setDoctors(nextDoctors);
      setLoadError('');
      return true;
    } catch (error) {
      setLoadError(serviceErrorMessage(error, true));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  const branchNames = useMemo(() => new Map(branches.map(branch => [branch.id, branch.name])), [branches]);
  const visibleServices = useMemo(() => {
    const term = search.trim().toLowerCase();
    return services.filter(service => {
      const matchesSearch = !term || [service.name, service.description, service.requirements]
        .some(value => value.toLowerCase().includes(term));
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'active' ? service.active : !service.active);
      const matchesBranch = branchFilter === 'all' || Boolean(branchAssignment(service, branchFilter));
      return matchesSearch && matchesStatus && matchesBranch;
    });
  }, [branchFilter, search, services, statusFilter]);

  const selectedService = services.find(service => service.id === selectedId) ?? null;

  const openAdd = () => {
    setEditingId(null);
    setForm(emptyService(branches));
    setFormError('');
    setActionError('');
    setNotice('');
    setFormOpen(true);
  };

  const openEdit = (service: ClinicService) => {
    setEditingId(service.id);
    setSelectedId(service.id);
    setForm(toForm(service, branches));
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

  const toggleBranch = (branchId: string, enabled: boolean) => {
    setForm(current => ({
      ...current,
      assignments: {
        ...current.assignments,
        [branchId]: { ...(current.assignments[branchId] ?? { doctorIds: [] }), enabled }
      }
    }));
  };

  const validate = () => {
    const name = form.name.trim();
    const description = form.description.trim();
    const requirements = form.requirements.trim();
    const durationMinutes = Number(form.durationMinutes);
    if (!name) return 'Enter a service name.';
    if (name.length > 120 || description.length > 1000 || requirements.length > 1000) return 'A service field exceeds its maximum length.';
    if (!Number.isInteger(durationMinutes) || durationMinutes < 1) return 'Duration must be a positive whole number of minutes.';
    if (durationMinutes > 120) return 'Service duration cannot exceed 120 minutes.';

    const existing = services.find(service => service.id === editingId);
    const retainedBranches = new Set(existing?.branchAssignments.map(assignment => assignment.branchId) ?? []);
    const savedAssignmentCount = Object.entries(form.assignments)
      .filter(([branchId, assignment]) => assignment.enabled || retainedBranches.has(branchId)).length;
    if (savedAssignmentCount > MAX_SERVICE_BRANCH_ASSIGNMENTS) {
      return `A service can be offered at up to ${MAX_SERVICE_BRANCH_ASSIGNMENTS} branches.`;
    }
    const enabledBranches = Object.entries(form.assignments).filter(([, assignment]) => assignment.enabled);
    if (enabledBranches.length === 0) return 'Assign this service to at least one branch.';
    for (const [id] of enabledBranches) {
      if (!branches.some(branch => branch.id === id)) return 'Choose an existing clinic branch for every service assignment.';
    }
    return '';
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError('');
    setActionError('');
    setNotice('');
    const validationMessage = validate();
    if (validationMessage) {
      setFormError(validationMessage);
      return;
    }

    const existing = services.find(service => service.id === editingId);
    const previouslyAssigned = new Set(existing?.branchAssignments.map(assignment => assignment.branchId) ?? []);
    const assignments: Pick<ServiceBranchAssignment, 'branchId' | 'enabled' | 'doctorIds'>[] = Object.entries(form.assignments)
      .filter(([id, assignment]) => assignment.enabled || previouslyAssigned.has(id))
      .map(([branchId, assignment]) => {
        const hasExistingAssignment = existing?.branchAssignments.some(item => item.branchId === branchId) === true;
        // Keep existing qualification snapshots intact for compatibility. New
        // branch assignments start from that branch's doctor roster, so Admins
        // no longer select doctors individually for each service.
        const doctorIds = hasExistingAssignment
          ? assignment.doctorIds
          : doctors.filter(doctor => doctor.branchId === branchId).map(doctor => doctor.id);
        return { branchId, enabled: assignment.enabled, doctorIds };
      });

    const input: ServiceInput = {
      name: form.name.trim(),
      description: form.description.trim(),
      durationMinutes: Number(form.durationMinutes),
      requirements: form.requirements.trim(),
      active: form.active,
      branchAssignments: assignments
    };

    setSaving(true);
    try {
      const id = await saveService(input, editingId ?? undefined);
      setSelectedId(id);
      closeForm();
      setNotice(`${input.name} was ${editingId ? 'updated' : 'added'}.`);
      await loadData();
    } catch (error) {
      setFormError(serviceErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const toggleServiceActive = async (service: ClinicService) => {
    setBusyServiceId(service.id);
    setActionError('');
    setNotice('');
    try {
      const existingAssignments = service.branchAssignments;
      const assignments = existingAssignments.map(assignment => ({
        branchId: assignment.branchId,
        enabled: assignment.enabled,
        doctorIds: assignment.doctorIds
      }));
      await saveService({
        name: service.name,
        description: service.description,
        durationMinutes: service.durationMinutes,
        requirements: service.requirements,
        active: !service.active,
        branchAssignments: assignments
      }, service.id);
      setServices(current => current.map(item => item.id === service.id ? { ...item, active: !service.active } : item));
      setNotice(`${service.name} was ${service.active ? 'deactivated' : 'activated'}.`);
    } catch (error) {
      setActionError(serviceErrorMessage(error));
    } finally {
      setBusyServiceId(null);
    }
  };

  const renderBranches = (service: ClinicService) => {
    const enabled = service.branchAssignments.filter(assignment => assignment.enabled);
    if (!enabled.length) return <span className="admin-services-muted">No branches enabled</span>;
    return <div className="admin-services-branch-tags">{enabled.map(assignment => <span key={assignment.branchId}>
      {branchNames.get(assignment.branchId) ?? 'Branch unavailable'}
    </span>)}</div>;
  };

  return <div className="admin-services">
    <div className="admin-services-heading">
      <div><h1>Services</h1><p>Manage service descriptions, duration, preparation, and branch assignments.</p></div>
      <button type="button" className="admin-services-primary" onClick={openAdd}><Plus size={16} />Add Service</button>
    </div>

    {notice && <p className="admin-services-notice" role="status"><Check size={15} />{notice}</p>}
    {actionError && <p className="admin-services-error" role="alert">{actionError}</p>}

    <section className="admin-services-panel" aria-labelledby="service-directory-title">
      <div className="admin-services-panel-heading"><div><h2 id="service-directory-title">Service Directory</h2><p>Review services and the clinic branches where they are offered.</p></div>
        <span className="admin-services-result-count">{loading ? 'Loading…' : `${visibleServices.length} of ${services.length}`}</span>
      </div>
      <div className="admin-services-filters">
        <label className="admin-services-search"><Search size={15} aria-hidden="true" /><span className="admin-services-sr-only">Search services</span>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search service name or description" />
        </label>
        <label><span>Branch</span><select value={branchFilter} onChange={event => setBranchFilter(event.target.value)}><option value="all">All branches</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
        <label><span>Status</span><select value={statusFilter} onChange={event => setStatusFilter(event.target.value as ServiceStatusFilter)}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
      </div>

      {loadError ? <div className="admin-services-state admin-services-load-error" role="alert"><p>{loadError}</p><button type="button" className="admin-services-secondary" onClick={() => void loadData()}>Retry</button></div>
        : loading ? <div className="admin-services-state"><span className="admin-services-spinner" />Loading services…</div>
        : visibleServices.length === 0 ? <div className="admin-services-state admin-services-empty"><ClipboardList size={22} /><strong>{services.length ? 'No matching services' : 'No services yet'}</strong><span>{services.length ? 'Change the search or filters and try again.' : 'Add a service to begin building the clinic service directory.'}</span></div>
        : <div className="admin-services-table-wrap"><table className="admin-services-table">
          <thead><tr><th scope="col">Service</th><th scope="col">Duration</th><th scope="col">Description</th><th scope="col">Assigned branches</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead>
          <tbody>{visibleServices.map(service => <tr key={service.id} className={selectedId === service.id ? 'is-selected' : ''}>
            <td><strong>{service.name}</strong></td><td>{service.durationMinutes} min</td><td className="admin-services-description">{service.description || '—'}</td><td>{renderBranches(service)}</td>
            <td><span className={`admin-services-status ${service.active ? 'is-active' : 'is-inactive'}`}>{service.active ? 'Active' : 'Inactive'}</span></td>
            <td><div className="admin-services-row-actions">
              <button type="button" className="admin-services-icon-button" aria-label={`Edit ${service.name}`} onClick={() => openEdit(service)}><Pencil size={14} /></button>
              <button type="button" className="admin-services-status-button" disabled={busyServiceId === service.id} onClick={() => void toggleServiceActive(service)}>{busyServiceId === service.id ? 'Saving…' : service.active ? 'Deactivate' : 'Activate'}</button>
            </div></td>
          </tr>)}</tbody>
        </table></div>}
    </section>

    {formOpen && <section className="admin-services-form-panel" aria-labelledby="service-form-title">
      <div className="admin-services-panel-heading"><div><h2 id="service-form-title">{editingId ? 'Edit Service' : 'Add Service'}</h2><p>Choose the branches where patients can book this service.</p></div>
        <button type="button" className="admin-services-icon-button" aria-label="Close service form" onClick={closeForm}><X size={17} /></button>
      </div>
      <form className="admin-services-form" onSubmit={event => void handleSave(event)}>
        <label>Service name<input required maxLength={120} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} placeholder="Enter service name" /></label>
        <label>Duration in minutes<input required type="number" min="1" max="120" step="1" value={form.durationMinutes} onChange={event => setForm(current => ({ ...current, durationMinutes: event.target.value }))} /><small>Services may be 1–120 minutes. Longer durations are not supported.</small></label>
        <label className="admin-services-wide">Description<textarea maxLength={1000} rows={3} value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))} placeholder="Describe the service" /></label>
        <label className="admin-services-wide">Requirements / preparation<textarea maxLength={1000} rows={3} value={form.requirements} onChange={event => setForm(current => ({ ...current, requirements: event.target.value }))} placeholder="Instructions for patients" /></label>

        <fieldset className="admin-services-assignments admin-services-wide">
          <legend>Branch availability</legend>
          <p>Existing booking eligibility and working-hour settings determine which doctors can be selected at each branch.</p>
          {branches.length === 0 ? <div className="admin-services-inline-empty">No clinic branches are available.</div> : <div className="admin-services-branch-grid">
            {branches.map(branch => {
              const assignment = form.assignments[branch.id] ?? { enabled: false, doctorIds: [] };
              return <article className={`admin-services-branch-card ${assignment.enabled ? 'is-enabled' : ''}`} key={branch.id}>
                <label className="admin-services-branch-toggle"><input type="checkbox" checked={assignment.enabled} onChange={event => toggleBranch(branch.id, event.target.checked)} />
                  <span><strong>{branch.name}</strong><small>{branch.active ? 'Active branch' : 'Inactive branch'}</small></span>
                </label>
              </article>;
            })}
          </div>}
        </fieldset>

        <label className="admin-services-active-toggle admin-services-wide"><input type="checkbox" checked={form.active} onChange={event => setForm(current => ({ ...current, active: event.target.checked }))} />
          <span><strong>Service is active</strong><small>Inactive services are unavailable for future booking integration.</small></span>
        </label>
        {formError && <p className="admin-services-error admin-services-wide" role="alert">{formError}</p>}
        <div className="admin-services-form-actions admin-services-wide"><button type="button" className="admin-services-secondary" onClick={closeForm} disabled={saving}>Cancel</button>
          <button type="submit" className="admin-services-primary" disabled={saving || branches.length === 0}>{saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Service'}</button></div>
      </form>
    </section>}

    {selectedService && !formOpen && <section className="admin-services-details" aria-label="Selected service summary">
      <div><p className="admin-services-eyebrow">SERVICE DETAILS</p><h2>{selectedService.name}</h2><p>{selectedService.description || 'No description provided.'}</p>
        {selectedService.requirements && <p><strong>Requirements:</strong> {selectedService.requirements}</p>}
      </div><button type="button" className="admin-services-secondary" onClick={() => openEdit(selectedService)}>Edit service</button>
    </section>}
  </div>;
}
