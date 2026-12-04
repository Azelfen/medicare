import { useCallback, useEffect, useMemo, useState } from 'react';
import { FirebaseError } from 'firebase/app';
import { CalendarDays, Eye, Search, X } from 'lucide-react';
import {
  fetchAdminAppointments,
  formatDay
} from './AppointmentsStore';
import type { Appointment, AppointmentStatus } from './AppointmentsStore';
import { fetchBranchRecords } from './BranchProvide';
import type { BranchRecord } from './BranchProvide';
import './AdminAppointmentManagement.css';

function appointmentError(error: unknown, loading = false) {
  if (error instanceof FirebaseError && error.code === 'permission-denied') {
    return 'Firebase denied access. Confirm the signed-in account has the admin role in Firestore.';
  }
  if (error instanceof FirebaseError && (error.code === 'unavailable' || error.code === 'network-request-failed')) {
    return 'Firebase is unavailable. Check the connection and try again.';
  }
  return loading ? 'Could not load appointments. Try again.' : 'Could not load appointments. Refresh and try again.';
}

function statusClass(status: AppointmentStatus) {
  return status.toLowerCase();
}

export function AdminAppointmentManagement() {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AppointmentStatus>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedReference, setSelectedReference] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [nextAppointments, nextBranches] = await Promise.all([fetchAdminAppointments(), fetchBranchRecords()]);
      setAppointments(nextAppointments);
      setBranches(nextBranches);
      setLoadError('');
      return true;
    } catch (failure) {
      setLoadError(appointmentError(failure, true));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  const filteredAppointments = useMemo(() => {
    const term = search.trim().toLowerCase();
    return appointments.filter(appointment => {
      const matchesText = !term || [appointment.fullName, appointment.reference, appointment.email, appointment.phone,
        appointment.doctorName, appointment.serviceName, appointment.branchName]
        .filter((value): value is string => typeof value === 'string')
        .some(value => value.toLowerCase().includes(term));
      const matchesBranch = branchFilter === 'all' || appointment.branchId === branchFilter;
      const matchesStatus = statusFilter === 'all' || appointment.status === statusFilter;
      const matchesFrom = !dateFrom || appointment.dateKey >= dateFrom;
      const matchesTo = !dateTo || appointment.dateKey <= dateTo;
      return matchesText && matchesBranch && matchesStatus && matchesFrom && matchesTo;
    });
  }, [appointments, branchFilter, dateFrom, dateTo, search, statusFilter]);

  const selectedAppointment = appointments.find(appointment => appointment.reference === selectedReference) ?? null;
  const branchNames = useMemo(() => new Map(branches.map(branch => [branch.id, branch.name])), [branches]);

  return <div className="admin-appointments">
    <div className="admin-appt-heading">
      <div><h1>System-wide Appointments</h1><p>View and monitor appointment records across all clinic branches.</p></div>
      <span className="admin-appt-total"><CalendarDays size={16} />{loading ? 'Loading' : `${appointments.length} appointments`}</span>
    </div>

    <section className="admin-appt-panel" aria-labelledby="admin-appt-directory-title">
      <div className="admin-appt-panel-heading"><div><h2 id="admin-appt-directory-title">Appointment Directory</h2><p>Search and filter appointment records across all branches.</p></div>
        <span className="admin-appt-result-count">{loading ? 'Loading…' : `${filteredAppointments.length} of ${appointments.length}`}</span>
      </div>
      <div className="admin-appt-filters">
        <label className="admin-appt-search"><Search size={15} aria-hidden="true" /><span className="admin-appt-sr-only">Search by patient, reference or contact</span>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Patient name, reference, email, or phone" />
        </label>
        <label><span>Branch</span><select value={branchFilter} onChange={event => setBranchFilter(event.target.value)}><option value="all">All branches</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
        <label><span>From date</span><input type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} /></label>
        <label><span>To date</span><input type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} /></label>
        <label><span>Status</span><select value={statusFilter} onChange={event => setStatusFilter(event.target.value as 'all' | AppointmentStatus)}>
          <option value="all">All statuses</option><option value="Requested">Requested</option><option value="Upcoming">Upcoming</option><option value="Completed">Completed</option><option value="Cancelled">Cancelled</option>
        </select></label>
      </div>
      {dateFrom && dateTo && dateFrom > dateTo && <p className="admin-appt-filter-hint" role="alert">The start date is after the end date.</p>}

      {loadError ? <div className="admin-appt-state admin-appt-load-error" role="alert"><p>{loadError}</p><button type="button" className="admin-appt-secondary" onClick={() => { setLoading(true); void loadData(); }}>Retry</button></div>
        : loading ? <div className="admin-appt-state"><span className="admin-appt-spinner" />Loading appointments…</div>
        : filteredAppointments.length === 0 ? <div className="admin-appt-state admin-appt-empty"><CalendarDays size={22} /><strong>{appointments.length ? 'No matching appointments' : 'No appointments found'}</strong><span>{appointments.length ? 'Change the search or filters and try again.' : 'Appointment records will appear here when patients book.'}</span></div>
        : <div className="admin-appt-table-wrap"><table className="admin-appt-table">
          <thead><tr><th scope="col">Date &amp; time</th><th scope="col">Patient</th><th scope="col">Service</th><th scope="col">Doctor</th><th scope="col">Branch</th><th scope="col">Reference</th><th scope="col">Status</th><th scope="col">View</th></tr></thead>
          <tbody>{filteredAppointments.map(appointment => <tr key={appointment.reference} className={selectedReference === appointment.reference ? 'is-selected' : ''}>
            <td><strong>{formatDay(appointment.dateKey, 'short')}</strong><span>{appointment.slot}</span></td>
            <td><strong>{appointment.fullName}</strong><span>{appointment.phone}</span></td>
            <td>{appointment.serviceName || 'Not recorded'}</td>
            <td>{appointment.doctorName || 'No preference recorded'}</td>
            <td>{appointment.branchName || branchNames.get(appointment.branchId) || 'Branch unavailable'}</td>
            <td className="admin-appt-reference">#{appointment.reference}</td>
            <td><span className={`admin-appt-status is-${statusClass(appointment.status)}`}>{appointment.status}</span></td>
            <td><button type="button" className="admin-appt-view" onClick={() => setSelectedReference(appointment.reference)} aria-label={`View appointment ${appointment.reference}`}><Eye size={14} /> View</button></td>
          </tr>)}</tbody>
        </table></div>}
    </section>

    {selectedAppointment && <section className="admin-appt-details" aria-labelledby="admin-appt-details-title">
      <div className="admin-appt-details-heading"><div><p className="admin-appt-eyebrow">APPOINTMENT DETAILS</p><h2 id="admin-appt-details-title">#{selectedAppointment.reference}</h2></div>
        <button type="button" className="admin-appt-close" aria-label="Close appointment details" onClick={() => setSelectedReference(null)}><X size={17} /></button>
      </div>
      <div className="admin-appt-details-grid">
        <div><small>Date and time</small><strong>{formatDay(selectedAppointment.dateKey, 'full')} · {selectedAppointment.slot}</strong></div>
        <div><small>Status</small><strong><span className={`admin-appt-status is-${statusClass(selectedAppointment.status)}`}>{selectedAppointment.status}</span></strong></div>
        <div><small>Patient name</small><strong>{selectedAppointment.fullName}</strong></div>
        <div><small>Email</small><strong>{selectedAppointment.email}</strong></div>
        <div><small>Contact number</small><strong>{selectedAppointment.phone}</strong></div>
        <div><small>Service</small><strong>{selectedAppointment.serviceName || 'Not recorded'}</strong></div>
        <div><small>Doctor</small><strong>{selectedAppointment.doctorName || 'No preference recorded'}</strong></div>
        <div><small>Branch</small><strong>{selectedAppointment.branchName || branchNames.get(selectedAppointment.branchId) || 'Branch unavailable'}</strong></div>
        <div className="admin-appt-detail-wide"><small>Branch address and contact</small><strong>{selectedAppointment.branchAddress} · {selectedAppointment.branchPhone}</strong></div>
        <div className="admin-appt-detail-wide"><small>Visit reason</small><strong>{selectedAppointment.reason || 'No reason provided'}</strong></div>
        {selectedAppointment.rescheduledFrom && <div className="admin-appt-detail-wide"><small>Rescheduled from</small><strong>#{selectedAppointment.rescheduledFrom} · {selectedAppointment.rescheduleReason}</strong></div>}
      </div>
      <p className="admin-appt-read-only">This page is for appointment monitoring. Appointment changes are handled by the patient or assigned branch staff.</p>
    </section>}
  </div>;
}
