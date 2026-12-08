import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { FirebaseError } from 'firebase/app';
import {
  AlertCircle, ArrowRight, CalendarDays, CalendarX, Check, CheckCircle2, Clock3, ClipboardList,
  LayoutDashboard, LogOut, MapPin, Menu, Plus, Power, PowerOff, RefreshCw, RotateCcw, Save, Search, Stethoscope, UsersRound, X
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { useBranches } from './BranchProvide';
import type { Branch } from './BranchesData';
import { decideStaffAppointmentChange, fetchStaffAppointments, fetchStaffPendingAppointmentChanges, transitionStaffAppointment } from './AppointmentsStore';
import type { Appointment, AppointmentChange, AppointmentStatus } from './AppointmentsStore';
import { fetchBranchDateExceptions, fetchSchedule, hourlySlotLabels, slotKeyOf, updateClosedDate, updateRecurringUnavailableSlot } from './ScheduleStore';
import type { Schedule } from './ScheduleStore';
import { fetchDoctorUnavailableDates, fetchDoctorsForBranch, markDoctorUnavailableDate, restoreDoctorAvailabilityDate, updateDoctorWeekdayAvailability } from './doctorstorage';
import type { Doctor, DoctorAvailabilityWindow, DoctorUnavailableDate, DoctorWeekday } from './doctorstorage';
import { fetchStaffBranchServices, updateBranchServiceEnabled } from './ServiceStore';
import type { ClinicService } from './ServiceStore';
import { isAppointmentStartInFuture, isValidDateKey, isValidOperatingWindow } from './ManilaTime';
import { PortalLogoutDialog } from './PortalLogoutDialog';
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
  schedule: "Manage your branch's operating hours, booking availability, and special closures.",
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

function formatUnavailableDate(dateKey: string) {
  const [year, month, day] = dateKey.split('-');
  const date = new Date(`${year}-${month}-${day}T00:00:00+08:00`);
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
  }).format(date);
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

function slotKeyToLabel(slotKey: string) {
  return formatTime(`${slotKey.slice(0, 2)}:${slotKey.slice(2)}`);
}

const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
const weekdayLabels: Record<(typeof weekdays)[number], string> = {
  monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday',
  friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday'
};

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
  const [logoutOpen, setLogoutOpen] = useState(false);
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
        <button type="button" className="staff-logout-icon" onClick={() => setLogoutOpen(true)} aria-label="Log out" title="Log out"><LogOut size={16} /></button>
      </div>
      <div className="staff-sidebar-foot">Signed in as Staff</div>
    </aside>

    {mobileNavOpen && <button type="button" className="staff-mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}

    <div className="staff-main">
      <header className="staff-topbar">
        <button type="button" className="staff-mobile-menu" aria-label={mobileNavOpen ? 'Close menu' : 'Open menu'} onClick={() => setMobileNavOpen(value => !value)}>
          {mobileNavOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <div className="staff-topbar-title"><strong>{pageTitle[page]}</strong><span>{pageSubtitle[page]}</span></div>
        <div className="staff-branch-chip" aria-label={`Assigned branch: ${branch?.name || 'Unavailable'}`}><MapPin size={15} /><span>{branch?.name || 'Assigned branch'}</span></div>
      </header>
      <main className="staff-content">
        {page === 'dashboard' && <StaffDashboard branch={branch} branchId={branchId} />}
        {page === 'appointments' && <StaffAppointments branchId={branchId} />}
        {page === 'schedule' && <StaffSchedule branchId={branchId} />}
        {page === 'doctors' && <StaffDoctors branchId={branchId} />}
          {page === 'services' && <StaffServices branchId={branchId} />}
      </main>
    </div>
    <PortalLogoutDialog open={logoutOpen} onClose={() => setLogoutOpen(false)} onConfirm={handleLogout} />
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
  const selectedCompletionIsFuture = selected ? isAppointmentStartInFuture(selected.dateKey, selected.slot) : false;

  const changeStatus = async (nextStatus: AppointmentStatus) => {
    if (!selected || !branchId) return;
    if (nextStatus === 'Completed' && isAppointmentStartInFuture(selected.dateKey, selected.slot)) {
      setActionError('Cannot mark completed before the scheduled appointment date and time.');
      return;
    }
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
      <div className="staff-panel-heading"><div><h2>Patient cancellation requests</h2><p>Cancellation requests for Upcoming appointments</p></div><span className="staff-count-chip">{changes.length}</span></div>
      {changesLoading ? <div className="staff-state"><span className="staff-spinner" />Loading requests…</div>
        : changes.length === 0 ? <div className="staff-empty-inline">No pending cancellation requests for this branch.</div>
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
          {selected.status === 'Upcoming' && <button type="button" className="staff-button primary" disabled={busy || selectedCompletionIsFuture} title={selectedCompletionIsFuture ? 'Cannot mark completed before the scheduled appointment date and time.' : undefined} aria-describedby={selectedCompletionIsFuture ? 'staff-completion-time-hint' : undefined} onClick={() => void changeStatus('Completed')}>{busy ? 'Saving…' : 'Mark completed'}</button>}
          {['Requested', 'Upcoming'].includes(selected.status) && <button type="button" className="staff-button danger" disabled={busy} onClick={() => void changeStatus('Cancelled')}>Cancel appointment</button>}
        </div>
        {selected.status === 'Upcoming' && selectedCompletionIsFuture && <p className="staff-completion-time-hint" id="staff-completion-time-hint">Cannot mark completed before the scheduled appointment date and time.</p>}
        {['Completed', 'Cancelled'].includes(selected.status) && <p className="staff-terminal-note">This appointment is complete. Its status cannot be changed by Staff.</p>}
      </section>
    </div>}
  </>;
}

function StaffSchedule({ branchId }: { branchId: string | null }) {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refreshInFlight = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [exceptionDate, setExceptionDate] = useState('');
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
    catch { setError("We couldn't load your branch schedule. Refresh and try again."); }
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
    }).catch(() => {
      if (!current) return;
      setError("We couldn't load your branch schedule. Refresh and try again.");
      setLoading(false);
    });
    return () => { current = false; };
  }, [branchId]);

  const toggleRecurringSlot = async (slotKey: string, unavailable: boolean) => {
    if (!branchId || saving) return;
    const label = slotKeyToLabel(slotKey);
    const confirmation = unavailable
      ? `Make ${label} unavailable? It will be unavailable across all operating days at this branch.`
      : `Make ${label} available again? Patients can book this time, subject to the branch's operating hours and other availability rules.`;
    if (!window.confirm(confirmation)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await updateRecurringUnavailableSlot(branchId, slotKey, unavailable);
      await load();
      setNotice('Changes saved.');
    } catch { setError('Could not save changes. Please try again.'); }
    finally { setSaving(false); }
  };

  const saveClosure = async (reopenDate?: string) => {
    if (!branchId || saving) return;
    const dateKey = reopenDate ?? exceptionDate;
    if (!isValidDateKey(dateKey) || (!reopenDate && !closureReason.trim())) { setError('Choose a valid closure date and enter a reason.'); return; }
    const formattedDate = formatDay(dateKey);
    const confirmation = reopenDate
      ? `Restore bookings for ${formattedDate}? Patients may book this date again if the branch schedule and other availability rules allow it.`
      : `Close the branch on ${formattedDate}? New appointments will be blocked for this date.`;
    if (!window.confirm(confirmation)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await updateClosedDate(branchId, dateKey, reopenDate ? null : closureReason.trim());
      setClosureReason('');
      await load();
      setNotice('Changes saved.');
    } catch { setError('Could not save changes. Please try again.'); }
    finally { setSaving(false); }
  };

  const availableHourlyStarts = schedule?.hoursConfigured ? hourlySlotLabels(schedule, 60) : [];

  return <>
    <div className="staff-page-heading"><div><p className="staff-eyebrow">BRANCH OPERATIONS</p><h1>Branch Schedule</h1><p>Manage your branch's operating hours, booking availability, and special closures.</p></div><button type="button" className="staff-button secondary" disabled={loading || refreshing || saving} aria-busy={refreshing} onClick={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }}>{refreshing ? <span className="staff-spinner" aria-hidden="true" /> : <RefreshCw size={14} />}{refreshing ? 'Refreshing…' : 'Refresh'}</button></div>
    {notice && <p className="staff-feedback is-success" role="status">{notice}</p>}
    <InlineState loading={loading} error={error} onRetry={() => void load()}>
      <div className="staff-schedule-grid">
        <section className="staff-panel staff-hours-card"><div className="staff-panel-heading"><div><h2>Regular Operating Hours</h2><p>Set the days and hours your branch accepts appointments. These branch-wide settings are managed by an Admin.</p></div><span className="staff-readonly-pill">Admin managed</span></div>{schedule?.hoursConfigured ? <><div className="staff-schedule-list staff-weekly-hours-list">{weekdays.map(day => {
          const isOpen = schedule.operatingDays.includes(day);
          return <div key={day}><span className="staff-schedule-date">{weekdayLabels[day]}</span><strong>{isOpen ? `${formatTime(schedule.open)} – ${formatTime(schedule.close)}` : 'Closed'}</strong></div>;
        })}</div><div className="staff-schedule-meta"><span>Appointment duration</span><strong>{schedule.duration} minutes</strong></div></> : <p className="staff-readonly-note">Hours and operating days have not been saved. Patients cannot book appointments at this branch until an Admin sets them.</p>}</section>
        <section className="staff-panel staff-recurring-slots-panel"><div className="staff-panel-heading"><div><h2>Recurring Time Slot Availability</h2><p>Control which appointment times patients can book at this branch. Changes apply to all operating days.</p></div><span className="staff-count-chip">{availableHourlyStarts.length} times</span></div>
          {!schedule?.hoursConfigured ? <div className="staff-empty-inline">Time slots will appear after an Admin saves this branch's operating hours.</div>
            : availableHourlyStarts.length === 0 ? <div className="staff-empty-inline">No hourly appointment times fit the saved branch hours.</div>
              : <div className="staff-recurring-slot-grid">{availableHourlyStarts.map(label => {
                const slotKey = slotKeyOf(label);
                const unavailable = schedule.unavailableSlots.includes(slotKey);
                return <article className={`staff-recurring-slot ${unavailable ? 'is-unavailable' : 'is-available'}`} key={slotKey}>
                  <div><strong>{label}</strong><span className={`staff-recurring-slot-status ${unavailable ? 'is-unavailable' : 'is-available'}`}>{unavailable ? 'Not available for booking' : 'Available for booking'}</span></div>
                  <button type="button" className={`staff-button ${unavailable ? 'primary' : 'secondary'}`} onClick={() => void toggleRecurringSlot(slotKey, !unavailable)} disabled={saving} aria-busy={saving}>
                    {saving ? <><span className="staff-spinner" aria-hidden="true" />Saving…</> : unavailable ? <><Power size={14} aria-hidden="true" />Make available</> : <><PowerOff size={14} aria-hidden="true" />Make unavailable</>}
                  </button>
                </article>;
              })}</div>}
        </section>
        <section className="staff-panel staff-closed-dates"><div className="staff-panel-heading"><div><h2>Closed Dates</h2><p>Temporarily close your branch on a specific date. Patients won't be able to book appointments on that date.</p></div><span className="staff-count-chip">{schedule?.closedDates.length ?? 0}</span></div>
          <div className="staff-schedule-edit-row staff-closure-edit"><label>Closure date<input aria-label="Closure date" type="date" value={exceptionDate} onChange={event => setExceptionDate(event.target.value)} /></label><label>Reason for closure<input aria-label="Reason for closure" value={closureReason} maxLength={160} onChange={event => setClosureReason(event.target.value)} placeholder="e.g. Holiday, maintenance, staff training" /></label><button type="button" className="staff-button primary" disabled={saving || !schedule?.hoursConfigured} aria-busy={saving} onClick={() => void saveClosure()}>{saving ? 'Saving…' : 'Close branch on this date'}</button></div>
          <h3 className="staff-closed-list-heading">Scheduled closures</h3>
          {(schedule?.closedDates.length ?? 0) === 0 ? <div className="staff-empty-inline">No branch closures scheduled.</div> : <div className="staff-closed-list">{schedule?.closedDates.map(item => {
            const isUnindexedLegacy = Boolean(schedule.legacyClosedDateCount && !schedule.legacyClosedDateKeys);
            return <article key={item.dateKey}><span>{formatDay(item.dateKey)}</span><strong>{item.reason || 'Branch closed'}</strong>{isUnindexedLegacy ? <small>An Admin must review this existing closure before it can be reopened.</small> : <button type="button" className="staff-link-button" disabled={saving} onClick={() => void saveClosure(item.dateKey)}>Restore availability</button>}</article>;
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
  const [editorError, setEditorError] = useState('');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [selectedDays, setSelectedDays] = useState<Set<DoctorWeekday>>(new Set());
  const [draftAvailability, setDraftAvailability] = useState<DoctorAvailabilityWindow | null>(null);
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [pendingHoursApply, setPendingHoursApply] = useState(false);
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [availabilityNotice, setAvailabilityNotice] = useState('');
  const [unavailableDates, setUnavailableDates] = useState<DoctorUnavailableDate[]>([]);
  const [selectedUnavailableDate, setSelectedUnavailableDate] = useState('');
  const [loadingUnavailableDates, setLoadingUnavailableDates] = useState(false);
  const [savingUnavailableDate, setSavingUnavailableDate] = useState(false);
  const [unavailableDateError, setUnavailableDateError] = useState('');
  const [unavailableDateNotice, setUnavailableDateNotice] = useState('');
  const unavailableDateLoadToken = useRef(0);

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

  const doctor = doctors.find(item => item.id === selectedDoctorId);
  const changedDays = doctor && draftAvailability
    ? weekdays.filter(day => JSON.stringify(doctor.availabilityWindows[day]) !== JSON.stringify(draftAvailability[day]))
    : [];
  const hasUnsavedChanges = changedDays.length > 0 || (pendingHoursApply && Boolean(windowStart || windowEnd));

  const refreshUnavailableDates = async (doctorId: string) => {
    if (!branchId) return;
    const token = ++unavailableDateLoadToken.current;
    setLoadingUnavailableDates(true);
    setUnavailableDateError('');
    try {
      const records = await fetchDoctorUnavailableDates(doctorId, branchId);
      if (token === unavailableDateLoadToken.current) setUnavailableDates(records);
    } catch (cause) {
      if (token !== unavailableDateLoadToken.current) return;
      if (cause instanceof FirebaseError) {
        console.warn('Could not load doctor-specific unavailable dates.', { code: cause.code, doctorId, branchId });
        setUnavailableDateError(cause.code === 'permission-denied'
          ? 'Access was denied. Ask an Admin to verify your active branch assignment and this doctor’s branch.'
          : cause.code === 'unavailable' || cause.code === 'network-request-failed'
            ? 'The connection failed while loading blocked dates. Check your connection and refresh.'
            : 'Could not load unavailable dates. Refresh to retry.');
      } else {
        console.error('Could not load doctor-specific unavailable dates.', cause);
        setUnavailableDateError('Could not load unavailable dates. Refresh to retry.');
      }
    } finally {
      if (token === unavailableDateLoadToken.current) setLoadingUnavailableDates(false);
    }
  };

  const addUnavailableDate = async () => {
    if (!doctor || !branchId || !selectedUnavailableDate) return;
    if (!isValidDateKey(selectedUnavailableDate) || selectedUnavailableDate < manilaToday()) {
      setUnavailableDateError('Choose today or a future calendar date.');
      return;
    }
    if (unavailableDates.some(item => item.dateKey === selectedUnavailableDate)) {
      setUnavailableDateError('This doctor is already marked unavailable on that date.');
      return;
    }
    setSavingUnavailableDate(true);
    setUnavailableDateError('');
    setUnavailableDateNotice('');
    try {
      await markDoctorUnavailableDate(doctor.id, branchId, selectedUnavailableDate);
      await refreshUnavailableDates(doctor.id);
      setSelectedUnavailableDate('');
      setUnavailableDateNotice(`${formatUnavailableDate(selectedUnavailableDate)} is now unavailable for new bookings.`);
    } catch (cause) {
      setUnavailableDateError(cause instanceof FirebaseError && cause.code === 'permission-denied'
        ? 'You can manage unavailable dates only for doctors in your active branch.'
        : cause instanceof Error ? cause.message : 'Could not mark this date unavailable.');
    } finally { setSavingUnavailableDate(false); }
  };

  const restoreUnavailableDate = async (dateKey: string) => {
    if (!doctor || !branchId || savingUnavailableDate) return;
    setSavingUnavailableDate(true);
    setUnavailableDateError('');
    setUnavailableDateNotice('');
    try {
      await restoreDoctorAvailabilityDate(doctor.id, branchId, dateKey);
      await refreshUnavailableDates(doctor.id);
      setUnavailableDateNotice(`${formatUnavailableDate(dateKey)} was restored to the doctor’s normal weekly availability.`);
    } catch (cause) {
      setUnavailableDateError(cause instanceof FirebaseError && cause.code === 'permission-denied'
        ? 'You can restore dates only for doctors in your active branch.'
        : cause instanceof Error ? cause.message : 'Could not restore this date.');
    } finally { setSavingUnavailableDate(false); }
  };

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [hasUnsavedChanges]);

  const clearEditor = () => {
    unavailableDateLoadToken.current += 1;
    setSelectedDoctorId('');
    setDraftAvailability(null);
    setSelectedDays(new Set());
    setWindowStart('');
    setWindowEnd('');
    setPendingHoursApply(false);
    setEditorError('');
    setUnavailableDates([]);
    setSelectedUnavailableDate('');
    setUnavailableDateError('');
    setUnavailableDateNotice('');
    setLoadingUnavailableDates(false);
  };

  const openAvailability = (doctor: Doctor) => {
    if (hasUnsavedChanges && !window.confirm('Discard unsaved availability changes and switch doctors?')) return;
    setSelectedDoctorId(doctor.id);
    setDraftAvailability({ ...doctor.availabilityWindows });
    setSelectedDays(new Set());
    setWindowStart('');
    setWindowEnd('');
    setPendingHoursApply(false);
    setAvailabilityNotice('');
    setEditorError('');
    setUnavailableDates([]);
    setSelectedUnavailableDate('');
    setUnavailableDateNotice('');
    void refreshUnavailableDates(doctor.id);
  };

  const closeEditor = () => {
    if (hasUnsavedChanges && !window.confirm('Discard unsaved availability changes?')) return;
    clearEditor();
  };

  const toggleDay = (day: DoctorWeekday) => {
    setSelectedDays(current => {
      const next = new Set(current);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return next;
    });
    if (windowStart || windowEnd) setPendingHoursApply(true);
    setEditorError('');
  };

  const selectWeekdays = () => {
    setSelectedDays(new Set<DoctorWeekday>(['monday', 'tuesday', 'wednesday', 'thursday', 'friday']));
    if (windowStart || windowEnd) setPendingHoursApply(true);
    setEditorError('');
  };

  const selectAllDays = () => {
    setSelectedDays(new Set(weekdays));
    if (windowStart || windowEnd) setPendingHoursApply(true);
    setEditorError('');
  };

  const clearDaySelection = () => {
    setSelectedDays(new Set());
    setWindowStart('');
    setWindowEnd('');
    setPendingHoursApply(false);
    setEditorError('');
  };

  const applyHoursToSelectedDays = () => {
    if (!draftAvailability || selectedDays.size === 0) {
      setEditorError('Select at least one weekday before applying working hours.');
      return;
    }
    if (!windowStart || !windowEnd || !isValidOperatingWindow(windowStart, windowEnd)) {
      setEditorError('Enter a valid start and end time. The end time must be later than the start time.');
      return;
    }
    setDraftAvailability(current => {
      if (!current) return current;
      const next = { ...current };
      selectedDays.forEach(day => { next[day] = { start: windowStart, end: windowEnd }; });
      return next;
    });
    setPendingHoursApply(false);
    setEditorError('');
    setAvailabilityNotice(`Hours staged for ${selectedDays.size} selected day${selectedDays.size === 1 ? '' : 's'}. Save changes to apply them.`);
  };

  const markWeekdayUnavailable = (day: DoctorWeekday) => {
    if (!draftAvailability || !draftAvailability[day]) return;
    setDraftAvailability(current => {
      if (!current) return current;
      const next = { ...current };
      next[day] = null;
      return next;
    });
    setEditorError('');
    setAvailabilityNotice(`${weekdayLabels[day]} staged as unavailable. Changes apply only after you save.`);
  };

  const discardDraft = () => {
    if (!doctor) return;
    setDraftAvailability({ ...doctor.availabilityWindows });
    setSelectedDays(new Set());
    setWindowStart('');
    setWindowEnd('');
    setPendingHoursApply(false);
    setEditorError('');
    setAvailabilityNotice('Unsaved changes were discarded.');
  };

  const saveAvailability = async () => {
    if (!branchId || !selectedDoctorId || !draftAvailability || savingAvailability || !doctor) return;
    if (pendingHoursApply && (windowStart || windowEnd)) {
      setEditorError(!windowStart || !windowEnd || !isValidOperatingWindow(windowStart, windowEnd)
        ? 'Complete a valid time range, then apply it to the selected days before saving.'
        : 'Apply the entered time range to the selected days before saving.');
      return;
    }
    if (changedDays.length === 0) {
      setEditorError('There are no schedule changes to save.');
      return;
    }
    const doctorId = doctor.id;
    const daysToSave = [...changedDays];
    setSavingAvailability(true);
    setEditorError('');
    setAvailabilityNotice('');
    let savedCount = 0;
    try {
      // Rules allow one weekday key per Staff update. Save each changed day
      // independently so every other saved day remains intact.
      for (const day of daysToSave) {
        await updateDoctorWeekdayAvailability(doctorId, branchId, day, draftAvailability[day]);
        savedCount += 1;
      }
      const refreshed = await fetchDoctorsForBranch(branchId);
      setDoctors(refreshed);
      const savedDoctor = refreshed.find(item => item.id === doctorId);
      if (savedDoctor) setDraftAvailability({ ...savedDoctor.availabilityWindows });
      setSelectedDays(new Set());
      setPendingHoursApply(false);
      setWindowStart('');
      setWindowEnd('');
      setAvailabilityNotice(`${doctor.name}'s weekly availability was saved and refreshed.`);
    } catch (cause) {
      try {
        setDoctors(await fetchDoctorsForBranch(branchId));
      } catch {
        // Retain the draft if a follow-up read cannot confirm the saved state.
      }
      setEditorError(savedCount > 0
        ? `Some days were saved (${savedCount} of ${daysToSave.length}). The latest schedule was refreshed; review the remaining unsaved changes and try again.`
        : cause instanceof Error ? cause.message : 'Could not save doctor availability.');
      setAvailabilityNotice('');
    } finally { setSavingAvailability(false); }
  };

  return <>
    <div className="staff-page-heading">
      <div><p className="staff-eyebrow">BRANCH RESOURCES</p><h1>Doctor Availability</h1><p>Review each doctor’s weekly working hours and manage availability for your branch.</p></div>
      <button type="button" className="staff-button secondary" onClick={() => void load()} disabled={loading || savingAvailability || hasUnsavedChanges}>
        {loading ? <span className="staff-spinner" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}{loading ? 'Refreshing…' : 'Refresh'}
      </button>
    </div>
    {availabilityNotice && <p className="staff-feedback is-success" role="status">{availabilityNotice}</p>}
    <InlineState loading={loading} error={error} onRetry={() => void load()} empty={doctors.length === 0 && !error ? 'No doctors are assigned to this branch.' : undefined}>
      <div className="staff-doctor-grid">{doctors.map(item => <article className={`staff-doctor-card ${selectedDoctorId === item.id ? 'is-editing' : ''}`} key={item.id}>
        <div className="staff-doctor-card-top"><span className="staff-doctor-avatar"><Stethoscope size={19} /></span><span className={`staff-status is-${item.active ? 'active' : 'inactive'}`}>{item.active ? 'Active' : 'Inactive'}</span></div>
        <h2>{item.name}</h2><p className="staff-doctor-specialty">{item.specialty || 'Specialty not listed'}</p>
        <div className="staff-week-overview" aria-label={`${item.name} weekly availability${selectedDoctorId === item.id && hasUnsavedChanges ? ', including unsaved changes' : ''}`}>
          {weekdays.map(day => {
            const window = selectedDoctorId === item.id && draftAvailability
              ? draftAvailability[day]
              : item.availabilityWindows[day];
            return <div className={`staff-week-overview-row ${window ? 'is-available' : 'is-unavailable'}`} key={day}>
              <strong>{weekdayLabels[day]}</strong><span>{window ? `${formatTime(window.start)}–${formatTime(window.end)}` : 'Unavailable'}</span>
            </div>;
          })}
        </div>
        {item.days && <p className="staff-readonly-note">Legacy availability note: {item.days}. This note does not set working hours.</p>}
        <button type="button" className="staff-button secondary staff-manage-availability" onClick={() => openAvailability(item)} disabled={savingAvailability}>
          <CalendarDays size={14} aria-hidden="true" />{selectedDoctorId === item.id ? 'Editing weekly hours' : 'Manage weekly hours'}
        </button>
      </article>)}</div>
    </InlineState>
    {doctor && draftAvailability && <section className="staff-panel staff-availability-editor" aria-labelledby="staff-availability-editor-title">
      <div className="staff-availability-editor-header">
        <div><p className="staff-eyebrow">WEEKLY SCHEDULE</p><h2 id="staff-availability-editor-title">Weekly Schedule</h2><p>Set the doctor's regular working hours for each day of the week.</p></div>
        <div className="staff-editor-header-actions"><span className="staff-readonly-pill">Branch-scoped</span><button type="button" className="staff-icon-button" onClick={closeEditor} disabled={savingAvailability} aria-label="Close availability editor"><X size={17} /></button></div>
      </div>

      <div className="staff-editor-state-row">
        <span className={`staff-draft-state ${hasUnsavedChanges ? 'is-unsaved' : 'is-saved'}`}>
          {hasUnsavedChanges ? <><Clock3 size={13} />Unsaved changes</> : <><CheckCircle2 size={13} />Saved schedule</>}
        </span>
        <span>{changedDays.length} changed day{changedDays.length === 1 ? '' : 's'}</span>
      </div>

      <div className="staff-availability-section">
        <div className="staff-availability-section-heading"><div><h3>Select working days</h3><p>Selected days receive the same time range when you apply it.</p></div>
          <div className="staff-day-shortcuts">
            <button type="button" onClick={selectWeekdays} disabled={savingAvailability}>Weekdays</button>
            <button type="button" onClick={selectAllDays} disabled={savingAvailability}>All days</button>
            <button type="button" onClick={clearDaySelection} disabled={savingAvailability || (selectedDays.size === 0 && !windowStart && !windowEnd)}>Clear</button>
          </div>
        </div>
        <div className="staff-day-picker" role="group" aria-label="Select working days to edit">
          {weekdays.map(day => {
            const window = draftAvailability[day];
            const selected = selectedDays.has(day);
            return <div className="staff-day-chip-wrap" key={day}>
              <button type="button" aria-pressed={selected} disabled={savingAvailability}
                className={`staff-day-chip ${selected ? 'is-selected' : ''} ${window ? 'has-hours' : 'is-unavailable'}`} onClick={() => toggleDay(day)}>
                <span className="staff-day-chip-title">{weekdayLabels[day]}</span>
                <span className="staff-day-chip-status">{window ? `${formatTime(window.start)}–${formatTime(window.end)}` : 'Unavailable'}</span>
                {selected && <Check size={14} className="staff-day-chip-check" aria-hidden="true" />}
              </button>
              {window && <button type="button" className="staff-weekday-unavailable" title={`Mark ${weekdayLabels[day]} unavailable in the weekly schedule`}
                aria-label={`Mark ${weekdayLabels[day]} unavailable`} onClick={() => markWeekdayUnavailable(day)} disabled={savingAvailability}>
                <CalendarX size={13} aria-hidden="true" />
              </button>}
            </div>;
          })}
        </div>
        <p className="staff-selection-hint">{selectedDays.size ? `${selectedDays.size} day${selectedDays.size === 1 ? '' : 's'} selected` : 'Select one or more days to edit.'}</p>
      </div>

      <div className="staff-availability-editor-grid">
        <section className="staff-hours-editor-card">
          <div className="staff-availability-section-heading"><div><h3>Set working hours</h3><p>One continuous window per selected weekday.</p></div><Clock3 size={17} aria-hidden="true" /></div>
          <div className="staff-time-inputs">
            <label>Start time<input type="time" value={windowStart} disabled={savingAvailability} onChange={event => { setWindowStart(event.target.value); setPendingHoursApply(true); setEditorError(''); }} /></label>
            <span className="staff-time-separator" aria-hidden="true">to</span>
            <label>End time<input type="time" value={windowEnd} disabled={savingAvailability} onChange={event => { setWindowEnd(event.target.value); setPendingHoursApply(true); setEditorError(''); }} /></label>
          </div>
          <div className="staff-hours-actions">
            <button type="button" className="staff-button primary" onClick={applyHoursToSelectedDays} disabled={savingAvailability || selectedDays.size === 0}><Check size={15} aria-hidden="true" />Apply hours to selected days</button>
          </div>
        </section>
      </div>

      {editorError && <p className="staff-feedback is-error" role="alert">{editorError}</p>}
      <div className="staff-availability-footer">
        <p>Changes apply only after you save.</p>
        <div>
          <button type="button" className="staff-button secondary" onClick={discardDraft} disabled={savingAvailability || !hasUnsavedChanges}>Discard changes</button>
          <button type="button" className="staff-button primary" onClick={() => void saveAvailability()} disabled={savingAvailability || changedDays.length === 0} aria-busy={savingAvailability}>
            {savingAvailability ? <><span className="staff-spinner" aria-hidden="true" />Saving…</> : <><Save size={15} aria-hidden="true" />Save Changes</>}
          </button>
        </div>
      </div>
    </section>}
    {doctor && <section className="staff-panel staff-unavailable-dates-panel" aria-labelledby="staff-unavailable-dates-title">
      <div className="staff-unavailable-dates-header">
        <div><p className="staff-eyebrow">DATE-SPECIFIC UNAVAILABILITY</p><h2 id="staff-unavailable-dates-title">Unavailable Dates</h2><p>Block specific calendar dates when this doctor cannot accept appointments. This does not change their regular weekly schedule.</p></div>
        <span className="staff-date-exception-icon"><CalendarX size={18} aria-hidden="true" /></span>
      </div>
      {unavailableDateNotice && <p className="staff-feedback is-success" role="status">{unavailableDateNotice}</p>}
      {unavailableDateError && <div className="staff-date-error-row"><p className="staff-feedback is-error" role="alert">{unavailableDateError}</p>
        {!loadingUnavailableDates && <button type="button" className="staff-button secondary" onClick={() => void refreshUnavailableDates(doctor.id)} disabled={savingUnavailableDate}><RefreshCw size={13} aria-hidden="true" />Refresh dates</button>}
      </div>}
      <div className="staff-date-block-form">
        <label htmlFor="staff-doctor-unavailable-date">Select date<input id="staff-doctor-unavailable-date" type="date" min={manilaToday()} value={selectedUnavailableDate} disabled={savingUnavailableDate || loadingUnavailableDates} onChange={event => { setSelectedUnavailableDate(event.target.value); setUnavailableDateError(''); setUnavailableDateNotice(''); }} /></label>
        <button type="button" className="staff-button primary" onClick={() => void addUnavailableDate()} disabled={savingUnavailableDate || loadingUnavailableDates || !selectedUnavailableDate || unavailableDates.some(item => item.dateKey === selectedUnavailableDate)} aria-busy={savingUnavailableDate}>
          {savingUnavailableDate ? <><span className="staff-spinner" aria-hidden="true" />Saving…</> : <><CalendarX size={15} aria-hidden="true" />Block date</>}
        </button>
      </div>
      <div className="staff-unavailable-date-list-heading"><h3>Blocked dates</h3><span>{unavailableDates.length}</span></div>
      {loadingUnavailableDates ? <p className="staff-date-list-state"><span className="staff-spinner" aria-hidden="true" />Loading unavailable dates…</p>
        : unavailableDateError ? null
          : unavailableDates.length === 0 ? <p className="staff-date-list-state">No dates have been blocked for this doctor.</p>
          : <ul className="staff-unavailable-date-list">{unavailableDates.map(item => <li key={item.dateKey}>
            <div><strong>{formatUnavailableDate(item.dateKey)}</strong><span className="staff-date-unavailable-badge">Unavailable</span></div>
            <button type="button" className="staff-button secondary staff-date-restore-button" onClick={() => void restoreUnavailableDate(item.dateKey)} disabled={savingUnavailableDate}>
              <RotateCcw size={14} aria-hidden="true" />Restore availability
            </button>
          </li>)}</ul>}
    </section>}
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
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try { setServices(await fetchStaffBranchServices(branchId)); }
    catch (error) {
      if (error instanceof FirebaseError && error.code === 'permission-denied') {
        setError('You do not have access to service assignments for this branch. Ask an Admin to verify your active branch assignment.');
      } else if (error instanceof FirebaseError && error.code === 'failed-precondition') {
        setError(error.message.toLowerCase().includes('requires an index')
          ? 'Service availability needs its Firestore query index. Ask an Admin to deploy the branchAssignments index.'
          : 'Service availability could not be queried. Ask an Admin to check the service directory configuration.');
      } else if (error instanceof FirebaseError && (error.code === 'unavailable' || error.code === 'network-request-failed')) {
        setError('The connection is unavailable. Check your connection and refresh.');
      } else {
        setError('Could not load active services for your assigned branch. Please refresh or contact an Admin.');
      }
    }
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
      : error ? null
        : services.length === 0 ? <InlineState>No active services are enabled for this branch.</InlineState>
      : <section className="staff-panel"><div className="staff-panel-heading"><div><h2>Assigned branch services</h2><p>Global service details and doctor qualifications are managed by Admins.</p></div><span>{services.length} services</span></div>
        <div className="staff-service-list">{services.map(service => {
          const assignment = service.branchAssignments.find(item => item.branchId === branchId);
          if (!assignment) return null;
          const isBusy = busyId === service.id;
          const actionLabel = assignment.enabled ? 'Disable at branch' : 'Enable at branch';
          return <article className="staff-service-row" key={service.id}>
            <div className="staff-service-copy">
              <h3>{service.name}</h3>
              <p>{service.description || 'No description provided.'}</p>
              <small>{service.durationMinutes} minutes · {assignment.doctorIds.length} qualified doctor{assignment.doctorIds.length === 1 ? '' : 's'}</small>
            </div>
            <div className="staff-service-actions">
              <span className={`staff-status-pill ${assignment.enabled ? 'is-active' : 'is-inactive'}`}>
                {assignment.enabled ? 'Available' : 'Disabled'}
              </span>
              <button
                type="button"
                className={`staff-service-action-button ${assignment.enabled ? 'is-disable' : 'is-enable'}`}
                disabled={Boolean(busyId)}
                aria-busy={isBusy}
                aria-label={`${isBusy ? (assignment.enabled ? 'Disabling' : 'Enabling') : actionLabel} ${service.name} at this branch`}
                onClick={() => void toggle(service)}
              >
                {isBusy
                  ? <><span className="staff-spinner" aria-hidden="true" />{assignment.enabled ? 'Disabling…' : 'Enabling…'}</>
                  : assignment.enabled
                    ? <><PowerOff size={15} aria-hidden="true" />Disable at branch</>
                    : <><Power size={15} aria-hidden="true" />Enable at branch</>}
              </button>
            </div>
          </article>;
        })}</div>
      </section>}
  </>;
}
