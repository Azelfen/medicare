import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle, ArrowRight, CalendarDays, CheckCircle2, Clock3, ClipboardList,
  LayoutDashboard, LogOut, MapPin, Menu, Plus, RefreshCw, Search, Stethoscope, UsersRound, X
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { useBranches } from './BranchProvide';
import type { Branch } from './BranchesData';
import { decideStaffAppointmentChange, fetchStaffAppointments, fetchStaffPendingAppointmentChanges, transitionStaffAppointment } from './AppointmentsStore';
import type { Appointment, AppointmentChange, AppointmentStatus } from './AppointmentsStore';
import { fetchBranchDateExceptions, fetchSchedule, updateBlockedSlots, updateClosedDate } from './ScheduleStore';
import type { Schedule } from './ScheduleStore';
import { fetchDoctorsForBranch, updateDoctorWeekdayAvailability } from './doctorstorage';
import type { Doctor, DoctorWeekday } from './doctorstorage';
import { fetchStaffBranchServices, updateBranchServiceEnabled } from './ServiceStore';
import type { ClinicService } from './ServiceStore';
import { hourlyBookingStartLabels, isValidDateKey } from './ManilaTime';
import './StaffPortal.css';

type StaffPage = 'dashboard' | 'appointments' | 'schedule' | 'doctors' | 'services';

const pageByPath: Record<string, StaffPage> = {
  '/staff': 'dashboard',
  '/staff/appointments': 'appointments',
  '/staff/schedule': 'schedule',
  '/staff/doctors': 'doctors',
  '/staff/services': 'services'
};

const pageTitle: Record<StaffPage, string> = {
  dashboard: 'Branch Dashboard',
  appointments: 'Appointment Management',
  schedule: 'Branch Schedule',
  doctors: 'Doctor Availability',
  services: 'Service Availability'
};

const pageSubtitle: Record<StaffPage, string> = {
  dashboard: 'A summary of appointments and activity at your branch',
  appointments: 'Review and manage appointments at your branch',
  schedule: 'Review operating hours and temporary closures',
  doctors: 'Review doctors and their working availability',
  services: 'Review services available at your branch'
};

function manilaToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function formatDay(dateKey: string, style: 'full' | 'short' = 'full') {
  const date = new Date(`${dateKey}T12:00:00+08:00`);
  return new Intl.DateTimeFormat('en-PH', style === 'full'
    ? { timeZone: 'Asia/Manila', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }
    : { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function formatTime(value: string) {
  const match = value.match(/^(\d{2}):(\d{2})$/);
  if (!match) return value;
  const hour24 = Number(match[1]);
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${match[2]} ${hour24 >= 12 ? 'PM' : 'AM'}`;
}

const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
const weekdayLabels: Record<(typeof weekdays)[number], string> = {
  monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday',
  friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday'
};

function doctorAvailabilitySummary(doctor: Doctor) {
  return weekdays.flatMap(day => {
    const window = doctor.availabilityWindows[day];
    return window ? [`${weekdayLabels[day]} · ${formatTime(window.start)}–${formatTime(window.end)}`] : [];
  });
}

function formatCreatedAt(value: number) {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  }).format(new Date(value));
}

function statusClass(status: AppointmentStatus) {
  return status.toLowerCase();
}

function InlineState({ loading, error, onRetry, empty, children }: {
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  empty?: string;
  children?: React.ReactNode;
}) {
  if (loading) return <div className="staff-state"><span className="staff-spinner" />Loading branch information…</div>;
  if (error) return <div className="staff-state is-error"><AlertCircle size={19} /><span>{error}</span>{onRetry && <button type="button" className="staff-button secondary" onClick={onRetry}>Try again</button>}</div>;
  if (empty) return <div className="staff-state is-empty">{empty}</div>;
  return <>{children}</>;
}

export function StaffPortal() {
  const { user, logout } = useAuth();
  const { branches } = useBranches();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const branchId = user?.role === 'staff' ? user.branchId : null;
  const branch: Branch | null = branchId ? branches.find(item => item.id === branchId) ?? null : null;
  const page = pageByPath[location.pathname] ?? 'dashboard';

  const handleLogout = () => {
    logout();
    navigate('/staff/login', { replace: true });
  };

  const navItems = [
    { to: '/staff', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/staff/appointments', label: 'Appointments', icon: CalendarDays },
    { to: '/staff/schedule', label: 'Branch Schedule', icon: Clock3 },
    { to: '/staff/doctors', label: 'Doctor Availability', icon: Stethoscope },
    { to: '/staff/services', label: 'Service Availability', icon: ClipboardList }
  ];

  return <div className="staff-shell">
    <aside className={`staff-sidebar ${mobileNavOpen ? 'is-open' : ''}`} aria-label="Staff navigation">
      <Link className="staff-brand" to="/" aria-label="MediCare Clinic home">
        <span className="staff-brand-mark" aria-hidden="true"><Plus size={18} strokeWidth={3} /></span>
        <span>MediCare Clinic</span>
      </Link>
      <p className="staff-portal-label">STAFF PORTAL</p>
      <nav className="staff-nav" aria-label="Staff portal">
        {navItems.map(({ to, label, icon: Icon, end }) => <NavLink
          key={to}
          to={to}
          end={end}
          onClick={() => setMobileNavOpen(false)}
          className={({ isActive }) => isActive ? 'is-active' : ''}
        ><Icon size={17} strokeWidth={1.8} /><span>{label}</span></NavLink>)}
      </nav>
      <div className="staff-sidebar-account">
        <span className="staff-avatar" aria-hidden="true">{(user?.name || 'S').charAt(0).toUpperCase()}</span>
        <div><strong>{user?.name || 'Clinic Staff'}</strong><span>{branch?.name || 'Assigned branch'}</span></div>
        <button type="button" className="staff-logout-icon" onClick={handleLogout} aria-label="Log out"><LogOut size={16} /></button>
      </div>
      <div className="staff-sidebar-foot">Signed in as Staff <span aria-hidden="true">•</span> <button type="button" onClick={handleLogout}>Log out</button></div>
    </aside>

    {mobileNavOpen && <button type="button" className="staff-mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}

    <div className="staff-main">
      <header className="staff-topbar">
        <button type="button" className="staff-mobile-menu" aria-label={mobileNavOpen ? 'Close menu' : 'Open menu'} onClick={() => setMobileNavOpen(value => !value)}>
          {mobileNavOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <div className="staff-topbar-brand"><span className="staff-topbar-mark" aria-hidden="true"><Plus size={17} strokeWidth={3} /></span><span>MediCare Clinic</span></div>
        <div className="staff-topbar-title"><strong>{pageTitle[page]}</strong><span>{pageSubtitle[page]}</span></div>
        <div className="staff-branch-chip" aria-label={`Assigned branch: ${branch?.name || 'Unavailable'}`}><MapPin size={15} /><span>{branch?.name || 'Assigned branch'}</span></div>
      </header>
      <main className="staff-content">
        {page === 'dashboard' && <StaffDashboard branch={branch} branchId={branchId} />}
        {page === 'appointments' && <StaffAppointments branchId={branchId} />}
        {page === 'schedule' && <StaffSchedule branch={branch} branchId={branchId} />}
        {page === 'doctors' && <StaffDoctors branchId={branchId} />}
          {page === 'services' && <StaffServices branchId={branchId} />}
      </main>
    </div>
  </div>;
}

function useAppointments(branchId: string | null) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refreshInFlight = useRef(false);
  const branchError = branchId ? '' : 'Your Staff account has no assigned branch. Contact an administrator.';

  const load = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    if (!branchId) {
      setAppointments([]);
      setError('Your Staff account has no assigned branch. Contact an administrator.');
      setLoading(false);
      refreshInFlight.current = false;
      return;
    }
    setLoading(true);
    setError('');
    try {
      setAppointments(await fetchStaffAppointments(branchId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load appointments for your branch.');
    } finally {
      setLoading(false);
      refreshInFlight.current = false;
    }
  }, [branchId]);

  useEffect(() => {
    if (!branchId) return;
    let current = true;
    fetchStaffAppointments(branchId).then(records => {
      if (!current) return;
      setAppointments(records);
      setError('');
      setLoading(false);
    }).catch(cause => {
      if (!current) return;
      setError(cause instanceof Error ? cause.message : 'Could not load appointments for your branch.');
      setLoading(false);
    });
    return () => { current = false; };
  }, [branchId]);
  return { appointments, loading: branchId ? loading : false, error: branchError || error, reload: load };
}

function useStaffChanges(branchId: string | null) {
  const [changes, setChanges] = useState<AppointmentChange[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    if (!branchId) { setChanges([]); setLoading(false); setError('Your Staff account has no assigned branch.'); return; }
    setLoading(true); setError('');
    try { setChanges(await fetchStaffPendingAppointmentChanges(branchId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load patient change requests.'); }
    finally { setLoading(false); }
  }, [branchId]);
  useEffect(() => { void reload(); }, [reload]);
  return { changes, loading: branchId ? loading : false, error: branchId ? error : 'Your Staff account has no assigned branch.', reload };
}

function StaffDashboard({ branch, branchId }: { branch: Branch | null; branchId: string | null }) {
  const { appointments, loading, error, reload } = useAppointments(branchId);
  const { changes, error: changesError, reload: reloadChanges } = useStaffChanges(branchId);
  const [refreshing, setRefreshing] = useState(false);
  const today = manilaToday();
  const todaysAppointments = useMemo(() => appointments
    .filter(item => item.dateKey === today && item.status !== 'Cancelled')
    .sort((a, b) => a.slot.localeCompare(b.slot)), [appointments, today]);
  const pending = useMemo(() => appointments.filter(item => item.status === 'Requested'), [appointments]);
  const upcoming = useMemo(() => appointments.filter(item => item.status === 'Upcoming' && item.dateKey >= today), [appointments, today]);
  const recent = useMemo(() => [...appointments].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5), [appointments]);

  return <>
    <div className="staff-page-heading">
      <div><p className="staff-eyebrow">BRANCH OVERVIEW</p><h1>{branch?.name || 'Branch Dashboard'}</h1><p>{branch?.address || 'Your assigned clinic branch'}{branch?.hours ? ` · ${branch.hours}` : ''}</p></div>
      <div className="staff-dashboard-heading-actions">
        <div className="staff-heading-date"><CalendarDays size={17} /><span>{formatDay(today)}</span></div>
        <button type="button" className="staff-button secondary" onClick={() => {
          setRefreshing(true);
          void Promise.all([reload(), reloadChanges()]).finally(() => setRefreshing(false));
        }} disabled={loading || refreshing} aria-busy={refreshing}>
          {refreshing ? <span className="staff-spinner" aria-hidden="true" /> : <RefreshCw size={14} />}
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
    </div>
    <InlineState loading={loading} error={error} onRetry={() => { void reload(); void reloadChanges(); }}>
      <section className="staff-stats" aria-label="Branch appointment summary">
        <article className="staff-stat-card"><span className="staff-stat-icon is-blue"><CalendarDays size={18} /></span><div><span>Today's appointments</span><strong>{todaysAppointments.length}</strong><small>Scheduled for today</small></div></article>
        <article className="staff-stat-card"><span className="staff-stat-icon is-amber"><Clock3 size={18} /></span><div><span>Pending requests</span><strong>{pending.length + changes.length}</strong><small>{pending.length} new bookings · {changes.length} patient changes</small></div></article>
        <article className="staff-stat-card"><span className="staff-stat-icon is-teal"><CheckCircle2 size={18} /></span><div><span>Upcoming appointments</span><strong>{upcoming.length}</strong><small>Confirmed future visits</small></div></article>
        <article className="staff-stat-card"><span className="staff-stat-icon is-navy"><UsersRound size={18} /></span><div><span>Total branch appointments</span><strong>{appointments.length}</strong><small>All available records</small></div></article>
      </section>

      <div className="staff-dashboard-grid">
        <section className="staff-panel staff-panel-wide">
          <div className="staff-panel-heading"><div><h2>Today's appointments</h2><p>{formatDay(today)}</p></div><Link className="staff-inline-link" to="/staff/appointments">View all <ArrowRight size={14} /></Link></div>
          {todaysAppointments.length === 0 ? <div className="staff-empty-inline">No appointments are scheduled for today.</div> : <div className="staff-appointment-list">
            {todaysAppointments.slice(0, 6).map(item => <Link className="staff-appointment-row" key={item.reference} to="/staff/appointments" state={{ reference: item.reference }}>
              <span className="staff-time-pill">{item.slot}</span>
              <span className="staff-appointment-person"><strong>{item.fullName}</strong><small>{item.reason || 'Appointment'} · {item.phone}</small></span>
              <span className={`staff-status is-${statusClass(item.status)}`}>{item.status}</span>
            </Link>)}
          </div>}
        </section>

        <section className="staff-panel">
          <div className="staff-panel-heading"><div><h2>Pending requests</h2><p>New bookings and patient changes</p></div><span className="staff-count-chip">{pending.length + changes.length}</span></div>
          {changesError && <p className="staff-feedback is-error" role="alert">{changesError}</p>}
          {pending.length + changes.length === 0 ? <div className="staff-empty-inline">No pending requests.</div> : <div className="staff-compact-list">
            {pending.slice(0, 4).map(item => <Link key={item.reference} to="/staff/appointments" state={{ reference: item.reference }}><span><strong>{item.fullName}</strong><small>{formatDay(item.dateKey, 'short')} · {item.slot}</small></span><ArrowRight size={14} /></Link>)}
            {changes.slice(0, 4).map(change => <Link key={`${change.appointment?.reference}-${change.id}`} to="/staff/appointments" state={{ reference: change.appointment?.reference, changeId: change.id }}><span><strong>{change.kind === 'cancellation' ? 'Cancellation' : 'Reschedule'} · {change.appointment?.fullName}</strong><small>{change.appointment ? formatDay(change.appointment.dateKey, 'short') : ''} · Review patient request</small></span><ArrowRight size={14} /></Link>)}
          </div>}
        </section>
      </div>

      <section className="staff-panel staff-recent-panel">
        <div className="staff-panel-heading"><div><h2>Recently Created Appointments</h2><p>Most recently created appointment records for this branch</p></div></div>
        {recent.length === 0 ? <div className="staff-empty-inline">No appointments have been created for this branch yet.</div> : <div className="staff-recent-list">
          {recent.map(item => <div className="staff-recent-row" key={item.reference}>
            <span className="staff-recent-mark"><CalendarDays size={15} /></span>
            <span><strong>{item.fullName}</strong><small>{item.reference} · {formatCreatedAt(item.createdAt)}</small></span>
            <span className={`staff-status is-${statusClass(item.status)}`}>{item.status}</span>
          </div>)}
        </div>}
      </section>
    </InlineState>
  </>;
}

function StaffAppointments({ branchId }: { branchId: string | null }) {
  const { appointments, loading, error, reload } = useAppointments(branchId);
  const { changes, loading: changesLoading, error: changesError, reload: reloadChanges } = useStaffChanges(branchId);
  const location = useLocation();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | AppointmentStatus>('All');
  const [dateFilter, setDateFilter] = useState('');
  const [selectedReference, setSelectedReference] = useState<string | null>(() =>
    (location.state as { reference?: string } | null)?.reference ?? null
  );
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [selectedChangeId, setSelectedChangeId] = useState<string | null>(() => (location.state as { changeId?: string } | null)?.changeId ?? null);
  const [decisionNote, setDecisionNote] = useState('');

  const term = search.trim().toLowerCase();
  const filtered = appointments.filter(item => {
    const matchesText = !term || [item.fullName, item.reference, item.email, item.phone].some(value => value.toLowerCase().includes(term));
    return matchesText && (statusFilter === 'All' || item.status === statusFilter) && (!dateFilter || item.dateKey === dateFilter);
  });
  const selected = appointments.find(item => item.reference === selectedReference) ?? null;
  const selectedChange = changes.find(item => item.id === selectedChangeId && item.appointment?.reference === selectedReference) ?? null;

  const changeStatus = async (nextStatus: AppointmentStatus) => {
    if (!selected || !branchId) return;
    const prompt = nextStatus === 'Cancelled'
      ? 'Cancel this appointment? The matching branch slot will be released in the same Firestore batch.'
      : `Move this appointment to ${nextStatus}?`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setActionError('');
    setActionMessage('');
    try {
      await transitionStaffAppointment(selected.reference, branchId, nextStatus);
      setActionMessage(`Appointment ${selected.reference} updated to ${nextStatus}.`);
      setSelectedReference(null);
      await reload();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not update this appointment.');
    } finally {
      setBusy(false);
    }
  };

  const decideChange = async (decision: 'approve' | 'reject') => {
    if (!selectedChange || !selectedReference || !branchId) return;
    const action = decision === 'approve' ? 'Approve' : 'Reject';
    const confirmation = selectedChange.kind === 'cancellation'
      ? `${action} this cancellation request? ${decision === 'approve' ? 'The appointment will be cancelled and its doctor reservation released atomically.' : 'The appointment and reservation will remain unchanged.'}`
      : `${action} this reschedule request? ${decision === 'approve' ? 'The requested slot will be revalidated and the reservation moved atomically.' : 'The current appointment and reservation will remain unchanged.'}`;
    if (!window.confirm(confirmation)) return;
    setBusy(true); setActionError(''); setActionMessage('');
    try {
      await decideStaffAppointmentChange(selectedReference, selectedChange.id, branchId, decision, decisionNote);
      setActionMessage(`${selectedChange.kind === 'cancellation' ? 'Cancellation' : 'Reschedule'} request ${decision === 'approve' ? 'approved' : 'rejected'}.`);
      setSelectedChangeId(null); setDecisionNote('');
      await Promise.all([reload(), reloadChanges()]);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not save the request decision. Refresh and try again.');
    } finally { setBusy(false); }
  };

  return <>
    <div className="staff-page-heading"><div><p className="staff-eyebrow">BRANCH OPERATIONS</p><h1>Appointment Management</h1><p>Search and update appointments for your assigned branch.</p></div><button type="button" className="staff-button secondary" onClick={() => { void reload(); void reloadChanges(); }} disabled={loading || changesLoading || busy}>Refresh</button></div>
    {actionMessage && <p className="staff-feedback is-success" role="status">{actionMessage}</p>}
    {actionError && <p className="staff-feedback is-error" role="alert">{actionError}</p>}
    {changesError && <p className="staff-feedback is-error" role="alert">{changesError}</p>}
    <section className="staff-panel staff-request-panel">
      <div className="staff-panel-heading"><div><h2>Patient change requests</h2><p>Cancellation and rescheduling requests for Upcoming appointments</p></div><span className="staff-count-chip">{changes.length}</span></div>
      {changesLoading ? <div className="staff-state"><span className="staff-spinner" />Loading requests…</div>
        : changes.length === 0 ? <div className="staff-empty-inline">No pending patient change requests for this branch.</div>
        : <div className="staff-request-grid">{changes.map(change => <button type="button" className={`staff-request-card ${selectedChangeId === change.id ? 'is-selected' : ''}`} key={`${change.appointment?.reference}-${change.id}`} onClick={() => { setSelectedReference(change.appointment?.reference ?? null); setSelectedChangeId(change.id); setDecisionNote(''); }}>
          <span className="staff-request-kind">{change.kind === 'cancellation' ? 'Cancellation' : 'Reschedule'}</span><strong>{change.appointment?.fullName || 'Patient'}</strong><small>{change.appointment ? `${formatDay(change.appointment.dateKey, 'short')} · ${change.appointment.slot}` : ''}</small><span>{change.reason}</span>
          {change.kind === 'reschedule' && <small>Requested: {change.preferredDateKey ? formatDay(change.preferredDateKey, 'short') : '—'} · {change.preferredSlot || '—'} · {change.preferredDoctorId ? 'Specific doctor' : 'No Preference'}</small>}
        </button>)}</div>}
    </section>
    <section className="staff-panel">
      <div className="staff-tools">
        <label className="staff-search"><Search size={16} /><span className="staff-sr-only">Search appointments</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search patient, reference, or contact" /></label>
        <label className="staff-filter"><span>Status</span><select value={statusFilter} onChange={event => setStatusFilter(event.target.value as 'All' | AppointmentStatus)}><option>All</option><option>Requested</option><option>Upcoming</option><option>Completed</option><option>Cancelled</option></select></label>
        <label className="staff-filter"><span>Appointment date</span><input type="date" value={dateFilter} onChange={event => setDateFilter(event.target.value)} /></label>
        <span className="staff-result-count">{loading ? 'Loading…' : `${filtered.length} appointments`}</span>
      </div>
      <InlineState loading={loading} error={error} onRetry={() => void reload()} empty={filtered.length === 0 && !error ? 'No appointments match these filters.' : undefined}>
        <div className="staff-table-wrap"><table className="staff-table">
          <thead><tr><th>Patient</th><th>Reference</th><th>Date & time</th><th>Contact</th><th>Status</th><th><span className="staff-sr-only">Details</span></th></tr></thead>
          <tbody>{filtered.map(item => <tr key={item.reference}>
            <td><strong>{item.fullName}</strong><small>{item.reason || 'Appointment'}</small></td>
            <td className="staff-mono">{item.reference}</td>
            <td>{formatDay(item.dateKey, 'short')}<small>{item.slot}</small></td>
            <td>{item.phone}<small>{item.email}</small></td>
            <td><span className={`staff-status is-${statusClass(item.status)}`}>{item.status}</span></td>
            <td><button type="button" className="staff-link-button" onClick={() => setSelectedReference(item.reference)}>Details</button></td>
          </tr>)}</tbody>
        </table></div>
      </InlineState>
    </section>

    {selected && <div className="staff-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelectedReference(null); }}>
      <section className="staff-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="staff-appointment-detail-title">
        <div className="staff-dialog-heading"><div><p className="staff-eyebrow">APPOINTMENT DETAILS</p><h2 id="staff-appointment-detail-title">{selected.fullName}</h2></div><button className="staff-icon-button" type="button" onClick={() => setSelectedReference(null)} aria-label="Close details"><X size={18} /></button></div>
        <dl className="staff-detail-grid"><div><dt>Reference</dt><dd>{selected.reference}</dd></div><div><dt>Status</dt><dd><span className={`staff-status is-${statusClass(selected.status)}`}>{selected.status}</span></dd></div><div><dt>Date</dt><dd>{formatDay(selected.dateKey)}</dd></div><div><dt>Time</dt><dd>{selected.slot}</dd></div><div><dt>Service</dt><dd>{selected.serviceName || selected.reason || 'Historical appointment'}</dd></div><div><dt>Duration</dt><dd>{selected.durationMinutes ? `${selected.durationMinutes} minutes` : 'Not recorded'}</dd></div><div><dt>Doctor</dt><dd>{selected.doctorName || (selected.doctorId === null ? 'No Preference' : 'Not recorded')}</dd></div><div><dt>Contact number</dt><dd>{selected.phone}</dd></div><div><dt>Email</dt><dd>{selected.email}</dd></div><div><dt>Reason for visit</dt><dd>{selected.reason || 'Not provided'}</dd></div><div><dt>Requested</dt><dd>{formatCreatedAt(selected.createdAt)}</dd></div><div><dt>Branch</dt><dd>{selected.branchName}</dd></div></dl>
        {selectedChange && <section className="staff-detail-request"><div><strong>Pending {selectedChange.kind} request</strong><span>Submitted {formatCreatedAt(selectedChange.createdAt)}</span><p>{selectedChange.reason}</p>{selectedChange.kind === 'reschedule' && <span>Requested date/time: {selectedChange.preferredDateKey ? formatDay(selectedChange.preferredDateKey, 'short') : '—'} · {selectedChange.preferredSlot || '—'} · {selectedChange.preferredDoctorId ? 'Requested doctor' : 'No Preference'}</span>}</div><label>Decision note (optional)<textarea value={decisionNote} maxLength={500} onChange={event => setDecisionNote(event.target.value)} placeholder="Add a note visible in the patient’s request history" /></label><div className="staff-dialog-actions"><button type="button" className="staff-button primary" disabled={busy} onClick={() => void decideChange('approve')}>{busy ? 'Saving…' : 'Approve request'}</button><button type="button" className="staff-button secondary" disabled={busy} onClick={() => void decideChange('reject')}>{busy ? 'Saving…' : 'Reject request'}</button></div></section>}
        <div className="staff-dialog-actions">
          {selected.status === 'Requested' && <button type="button" className="staff-button primary" disabled={busy} onClick={() => void changeStatus('Upcoming')}>{busy ? 'Saving…' : 'Approve appointment'}</button>}
          {selected.status === 'Upcoming' && <button type="button" className="staff-button primary" disabled={busy} onClick={() => void changeStatus('Completed')}>{busy ? 'Saving…' : 'Mark completed'}</button>}
          {['Requested', 'Upcoming'].includes(selected.status) && <button type="button" className="staff-button danger" disabled={busy} onClick={() => void changeStatus('Cancelled')}>Cancel appointment</button>}
        </div>
        {['Completed', 'Cancelled'].includes(selected.status) && <p className="staff-terminal-note">This appointment is complete. Its status cannot be changed by Staff.</p>}
      </section>
    </div>}
  </>;
}

function StaffSchedule({ branch, branchId }: { branch: Branch | null; branchId: string | null }) {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refreshInFlight = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [exceptionDate, setExceptionDate] = useState('');
  const [exceptionSlot, setExceptionSlot] = useState('');
  const [closureReason, setClosureReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    if (!branchId) { setError('Your Staff account has no assigned branch.'); setLoading(false); refreshInFlight.current = false; return; }
    setLoading(true);
    setError('');
    try {
      const [current, exceptions] = await Promise.all([fetchSchedule(branchId), fetchBranchDateExceptions(branchId)]);
      const blockedSlots = [...new Set([...current.blockedSlots, ...exceptions.blockedSlots])];
      const closedDates = [...new Map([...current.closedDates, ...exceptions.closedDates].map(item => [item.dateKey, item])).values()];
      setSchedule({ ...current, blockedSlots, closedDates });
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load the branch schedule.'); }
    finally { setLoading(false); refreshInFlight.current = false; }
  }, [branchId]);
  useEffect(() => {
    if (!branchId) return;
    let current = true;
    Promise.all([fetchSchedule(branchId), fetchBranchDateExceptions(branchId)]).then(([value, exceptions]) => {
      if (!current) return;
      const blockedSlots = [...new Set([...value.blockedSlots, ...exceptions.blockedSlots])];
      const closedDates = [...new Map([...value.closedDates, ...exceptions.closedDates].map(item => [item.dateKey, item])).values()];
      setSchedule({ ...value, blockedSlots, closedDates });
      setError('');
      setLoading(false);
    }).catch(cause => {
      if (!current) return;
      setError(cause instanceof Error ? cause.message : 'Could not load the branch schedule.');
      setLoading(false);
    });
    return () => { current = false; };
  }, [branchId]);

  const blockedSlots = (schedule?.blockedSlots ?? []).map(value => {
    const [dateKey, slot] = value.split('|');
    return { dateKey, slot };
  }).sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.slot.localeCompare(b.slot));

  const saveBlock = async (remove = false, item?: { dateKey: string; slot: string }) => {
    if (!branchId || saving) return;
    const dateKey = item?.dateKey ?? exceptionDate;
    const slot = item?.slot ?? exceptionSlot;
    if (!isValidDateKey(dateKey) || !slot) { setError('Choose a valid date and hourly interval.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      await updateBlockedSlots(branchId, remove ? [] : [`${dateKey}|${slot}`], remove ? [`${dateKey}|${slot}`] : []);
      setNotice(remove ? 'Blocked interval removed.' : 'Interval blocked for new bookings.');
      setExceptionSlot('');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update the branch schedule.'); }
    finally { setSaving(false); }
  };

  const saveClosure = async (reopenDate?: string) => {
    if (!branchId || saving) return;
    const dateKey = reopenDate ?? exceptionDate;
    if (!isValidDateKey(dateKey) || (!reopenDate && !closureReason.trim())) { setError('Choose a valid date and enter a closure reason.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      await updateClosedDate(branchId, dateKey, reopenDate ? null : closureReason.trim());
      setNotice(reopenDate ? 'Branch date reopened.' : 'Branch date closed for booking.');
      setClosureReason('');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update the branch closure.'); }
    finally { setSaving(false); }
  };

  const availableHourlyStarts = schedule?.hoursConfigured ? hourlyBookingStartLabels(schedule.open, schedule.close, 60) : [];

  return <>
    <div className="staff-page-heading"><div><p className="staff-eyebrow">BRANCH OPERATIONS</p><h1>Branch Schedule</h1><p>Manage date-specific availability for {branch?.name || 'your assigned branch'}.</p></div><button type="button" className="staff-button secondary" disabled={loading || refreshing || saving} aria-busy={refreshing} onClick={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }}>{refreshing ? <span className="staff-spinner" aria-hidden="true" /> : <RefreshCw size={14} />}{refreshing ? 'Refreshing…' : 'Refresh'}</button></div>
    {notice && <p className="staff-feedback is-success" role="status">{notice}</p>}
    <InlineState loading={loading} error={error} onRetry={() => void load()}>
      <div className="staff-schedule-grid">
        <section className="staff-panel staff-hours-card"><div className="staff-panel-heading"><div><h2>Operating hours</h2><p>Regular hours are controlled by Admin</p></div><span className="staff-readonly-pill">Admin managed</span></div><div className="staff-hours-display"><Clock3 size={20} /><strong>{schedule?.hoursConfigured ? `${formatTime(schedule.open)} – ${formatTime(schedule.close)}` : 'Not configured'}</strong></div>{schedule?.hoursConfigured ? <div className="staff-schedule-meta"><span>Schedule interval</span><strong>{schedule.duration} minutes</strong></div> : <p className="staff-readonly-note">This branch has no explicitly saved operating hours and currently offers no bookable slots.</p>}<p className="staff-readonly-note">Date-specific blocks and closures below affect the same reservation ledger used by booking.</p></section>
        <section className="staff-panel"><div className="staff-panel-heading"><div><h2>Blocked time slots</h2><p>Times unavailable for new bookings</p></div><span className="staff-count-chip">{blockedSlots.length}</span></div>
          <div className="staff-schedule-edit-row"><label>Date<input type="date" value={exceptionDate} onChange={event => setExceptionDate(event.target.value)} /></label><label>Hourly interval<select value={exceptionSlot} onChange={event => setExceptionSlot(event.target.value)} disabled={!schedule?.hoursConfigured}><option value="">Select time</option>{availableHourlyStarts.map(label => <option key={label}>{label}</option>)}</select></label><button type="button" className="staff-button primary" disabled={saving || !schedule?.hoursConfigured} onClick={() => void saveBlock()}>Block interval</button></div>
          {blockedSlots.length === 0 ? <div className="staff-empty-inline">No blocked time slots are configured.</div> : <div className="staff-schedule-list">{blockedSlots.map((item, index) => <div key={`${item.dateKey}-${item.slot}-${index}`}><span className="staff-schedule-date">{formatDay(item.dateKey, 'short')}</span><strong>{item.slot}</strong><button type="button" className="staff-link-button" disabled={saving} onClick={() => void saveBlock(true, item)}>Remove</button></div>)}</div>}
        </section>
        <section className="staff-panel staff-closed-dates"><div className="staff-panel-heading"><div><h2>Closed dates</h2><p>Branch closures and recorded reasons</p></div><span className="staff-count-chip">{schedule?.closedDates.length ?? 0}</span></div>
          <div className="staff-schedule-edit-row staff-closure-edit"><label>Date<input type="date" value={exceptionDate} onChange={event => setExceptionDate(event.target.value)} /></label><label>Reason<input value={closureReason} maxLength={160} onChange={event => setClosureReason(event.target.value)} placeholder="Holiday, maintenance…" /></label><button type="button" className="staff-button primary" disabled={saving || !schedule?.hoursConfigured} onClick={() => void saveClosure()}>Close date</button></div>
          {(schedule?.closedDates.length ?? 0) === 0 ? <div className="staff-empty-inline">No closed dates are configured.</div> : <div className="staff-closed-list">{schedule?.closedDates.map(item => {
            const isUnindexedLegacy = Boolean(schedule.legacyClosedDateCount && !schedule.legacyClosedDateKeys);
            return <article key={item.dateKey}><span>{formatDay(item.dateKey)}</span><strong>{item.reason || 'Branch closed'}</strong>{isUnindexedLegacy ? <small>Admin must index this legacy closure before it can be reopened.</small> : <button type="button" className="staff-link-button" disabled={saving} onClick={() => void saveClosure(item.dateKey)}>Reopen</button>}</article>;
          })}</div>}
        </section>
      </div>
    </InlineState>
  </>;
}

function StaffDoctors({ branchId }: { branchId: string | null }) {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [selectedDay, setSelectedDay] = useState<DoctorWeekday>('monday');
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [dayUnavailable, setDayUnavailable] = useState(true);
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [availabilityNotice, setAvailabilityNotice] = useState('');
  const load = useCallback(async () => {
    if (!branchId) { setDoctors([]); setError('Your Staff account has no assigned branch.'); setLoading(false); return; }
    setLoading(true);
    setError('');
    try { setDoctors(await fetchDoctorsForBranch(branchId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load doctors for your branch.'); }
    finally { setLoading(false); }
  }, [branchId]);
  useEffect(() => {
    if (!branchId) return;
    let current = true;
    fetchDoctorsForBranch(branchId).then(records => {
      if (!current) return;
      setDoctors(records);
      setError('');
      setLoading(false);
    }).catch(cause => {
      if (!current) return;
      setError(cause instanceof Error ? cause.message : 'Could not load doctors for your branch.');
      setLoading(false);
    });
    return () => { current = false; };
  }, [branchId]);

  const openAvailability = (doctor: Doctor) => {
    setSelectedDoctorId(doctor.id);
    const current = doctor.availabilityWindows[selectedDay];
    setDayUnavailable(!current);
    setWindowStart(current?.start ?? '');
    setWindowEnd(current?.end ?? '');
    setAvailabilityNotice('');
    setError('');
  };

  const selectDay = (day: DoctorWeekday) => {
    setSelectedDay(day);
    const doctor = doctors.find(item => item.id === selectedDoctorId);
    const current = doctor?.availabilityWindows[day];
    setDayUnavailable(!current);
    setWindowStart(current?.start ?? '');
    setWindowEnd(current?.end ?? '');
  };

  const saveAvailability = async () => {
    if (!branchId || !selectedDoctorId || savingAvailability) return;
    setSavingAvailability(true); setError(''); setAvailabilityNotice('');
    const current = doctors.find(item => item.id === selectedDoctorId);
    if (!current) { setError('Select a doctor from your assigned branch.'); setSavingAvailability(false); return; }
    const window = dayUnavailable ? null : { start: windowStart, end: windowEnd };
    try {
      await updateDoctorWeekdayAvailability(selectedDoctorId, branchId, selectedDay, window);
      setDoctors(list => list.map(item => item.id !== selectedDoctorId ? item : {
        ...item, availabilityWindows: { ...item.availabilityWindows, [selectedDay]: window }
      }));
      setAvailabilityNotice(`${current.name} availability saved for ${weekdayLabels[selectedDay]}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save doctor availability.'); }
    finally { setSavingAvailability(false); }
  };

  return <>
    <div className="staff-page-heading"><div><p className="staff-eyebrow">BRANCH RESOURCES</p><h1>Doctor Availability</h1><p>Doctors assigned to your branch and their configured working windows.</p></div><button type="button" className="staff-button secondary" onClick={() => void load()} disabled={loading || savingAvailability}>Refresh</button></div>
    {availabilityNotice && <p className="staff-feedback is-success" role="status">{availabilityNotice}</p>}
    <InlineState loading={loading} error={error} onRetry={() => void load()} empty={doctors.length === 0 && !error ? 'No doctors are assigned to this branch.' : undefined}>
      <div className="staff-doctor-grid">{doctors.map(doctor => <article className="staff-doctor-card" key={doctor.id}>
        <div className="staff-doctor-card-top"><span className="staff-doctor-avatar"><Stethoscope size={19} /></span><span className={`staff-status is-${doctor.active ? 'active' : 'inactive'}`}>{doctor.active ? 'Active' : 'Inactive'}</span></div>
        <h2>{doctor.name}</h2><p className="staff-doctor-specialty">{doctor.specialty || 'Specialty not listed'}</p>
        <div className="staff-doctor-days"><span>Configured weekly windows</span>{doctorAvailabilitySummary(doctor).length === 0 ? <strong>Not configured</strong> : doctorAvailabilitySummary(doctor).map(item => <strong key={item}>{item}</strong>)}</div>
        {doctor.days && <p className="staff-readonly-note">Legacy availability note: {doctor.days}. This note does not establish bookable working hours.</p>}
        <button type="button" className="staff-button secondary" onClick={() => openAvailability(doctor)}>Manage availability</button>
      </article>)}</div>
    </InlineState>
    {selectedDoctorId && (() => {
      const doctor = doctors.find(item => item.id === selectedDoctorId);
      if (!doctor) return null;
      return <section className="staff-panel staff-availability-editor"><div className="staff-panel-heading"><div><h2>Edit doctor availability</h2><p>Selected: {doctor.name} · {doctor.specialty}</p></div><span className="staff-readonly-pill">Branch-scoped</span></div>
        <div className="staff-weekday-picker">{weekdays.map(day => <button key={day} type="button" className={selectedDay === day ? 'is-active' : ''} onClick={() => selectDay(day)}>{weekdayLabels[day].slice(0, 3)}</button>)}</div>
        <div className="staff-schedule-edit-row"><label className="staff-checkbox-label"><input type="checkbox" checked={dayUnavailable} onChange={event => setDayUnavailable(event.target.checked)} /> Unavailable this day</label><label>Start time<input type="time" value={windowStart} disabled={dayUnavailable} onChange={event => setWindowStart(event.target.value)} /></label><label>End time<input type="time" value={windowEnd} disabled={dayUnavailable} onChange={event => setWindowEnd(event.target.value)} /></label><button type="button" className="staff-button primary" disabled={savingAvailability} onClick={() => void saveAvailability()}>{savingAvailability ? 'Saving…' : 'Save availability'}</button></div>
      </section>;
    })()}
  </>;
}

function StaffServices({ branchId }: { branchId: string | null }) {
  const [services, setServices] = useState<ClinicService[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (refresh = false) => {
    if (!branchId) { setServices([]); setError('Your Staff account has no assigned branch.'); setLoading(false); return; }
    refresh ? setRefreshing(true) : setLoading(true);
    setError('');
    try { setServices(await fetchStaffBranchServices(branchId)); }
    catch { setError('Could not load active services for your assigned branch. Please refresh or contact an Admin.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [branchId]);

  useEffect(() => { void load(); }, [load]);

  const toggle = async (service: ClinicService) => {
    if (!branchId || busyId) return;
    const assignment = service.branchAssignments.find(item => item.branchId === branchId);
    if (!assignment) return;
    setBusyId(service.id); setError(''); setNotice('');
    try {
      await updateBranchServiceEnabled(service.id, branchId, !assignment.enabled);
      setServices(current => current.map(item => item.id === service.id ? {
        ...item,
        branchAssignments: item.branchAssignments.map(entry => entry.branchId === branchId ? { ...entry, enabled: !assignment.enabled } : entry)
      } : item));
      setNotice(`${service.name} is now ${assignment.enabled ? 'unavailable' : 'available'} at your branch.`);
    } catch {
      setError('Firebase denied or could not save this branch service setting. Refresh and try again.');
    } finally { setBusyId(''); }
  };

  return <>
    <div className="staff-page-heading"><div><p className="staff-eyebrow">BRANCH RESOURCES</p><h1>Service Availability</h1><p>Services and qualified doctors assigned to your authenticated branch.</p></div><button type="button" className="staff-refresh" disabled={loading || refreshing} onClick={() => void load(true)}><RefreshCw size={14} className={refreshing ? 'is-spinning' : ''} />{refreshing ? 'Refreshing…' : 'Refresh'}</button></div>
    {notice && <p className="staff-action-notice" role="status">{notice}</p>}
    {error && <p className="staff-action-error" role="alert">{error}</p>}
    {loading ? <InlineState>Loading branch services…</InlineState>
      : services.length === 0 ? <InlineState>No active services are enabled for this branch.</InlineState>
      : <section className="staff-panel"><div className="staff-panel-heading"><div><h2>Assigned branch services</h2><p>Global service details and doctor qualifications are managed by Admins.</p></div><span>{services.length} services</span></div>
        <div className="staff-service-list">{services.map(service => {
          const assignment = service.branchAssignments.find(item => item.branchId === branchId);
          if (!assignment) return null;
          return <article className="staff-service-row" key={service.id}><div className="staff-service-copy"><h3>{service.name}</h3><p>{service.description || 'No description provided.'}</p><small>{service.durationMinutes} minutes · {assignment.doctorIds.length} qualified doctor{assignment.doctorIds.length === 1 ? '' : 's'}</small></div><div className="staff-service-actions"><span className={`staff-status-pill ${assignment.enabled ? 'is-active' : 'is-inactive'}`}>{assignment.enabled ? 'Available' : 'Unavailable'}</span><button type="button" className="staff-secondary" disabled={Boolean(busyId)} onClick={() => void toggle(service)}>{busyId === service.id ? 'Saving…' : assignment.enabled ? 'Disable at branch' : 'Enable at branch'}</button></div></article>;
        })}</div>
      </section>}
  </>;
}
