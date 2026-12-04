import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from './AuthContext';
import { cancelAppointment, fetchMyAppointments, fromDateKey, formatDay, statusOf, MAX_PENDING } from './AppointmentsStore';
import type { Appointment } from './AppointmentsStore';
import './Dashboard.css';
import './PatientPortal.css';
import './PatientPortalFigma.css';
import { ConfirmDialog } from './ConfirmDialog';

export function Dashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [toCancel, setToCancel] = useState<Appointment | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const refreshAppointments = async (manual = false) => {
    if (manual && refreshing) return;
    if (manual) setRefreshing(true);
    setLoadError('');
    try { setAppointments(await fetchMyAppointments()); }
    catch { setLoadError('Your appointment list could not be loaded. Check your connection and try again.'); }
    finally { setLoading(false); setRefreshing(false); }
  };

  useEffect(() => {
    void refreshAppointments();
  }, []);

  const pendingList = appointments
    .filter(item => ['Requested', 'Upcoming'].includes(statusOf(item)))
    .sort((a, b) => fromDateKey(a.dateKey).getTime() - fromDateKey(b.dateKey).getTime());
  const nextAppointment = pendingList[0];
  const otherUpcoming = pendingList;
  const history = appointments
    .filter(item => !['Requested', 'Upcoming'].includes(statusOf(item)))
    .sort((a, b) => fromDateKey(b.dateKey).getTime() - fromDateKey(a.dateKey).getTime());
  const waitingCount = appointments.filter(item => statusOf(item) === 'Requested').length;
  const atLimit = waitingCount >= MAX_PENDING;

  const confirmCancel = async () => {
    if (!toCancel) return;
    try {
      await cancelAppointment(toCancel.reference);
      setAppointments(await fetchMyAppointments());
    } catch {
      window.alert('Could not cancel the appointment');
    }
    setToCancel(null);
  };

  const reschedule = (item: Appointment) => navigate('/book', { state: item.status === 'Requested'
    ? { reschedule: item.reference }
    : { requestReference: item.reference } });

  return <div className="medicare-dashboard patient-dashboard-content">
    <main className="dash-main">
      <div className="dash-top">
        <div><h1>Welcome back, {user?.name}!</h1><p className="patient-dashboard-intro">Here is an overview of your clinic appointments.</p></div>
        <div className="patient-dashboard-tools">
          <button type="button" className="dash-outline" onClick={() => void refreshAppointments(true)} disabled={refreshing}><RefreshCw size={14} className={refreshing ? 'spin' : ''} /> {refreshing ? 'Refreshing…' : 'Refresh'}</button>
          <button type="button" className="dash-primary" disabled={atLimit} onClick={() => navigate('/book')}>Book an Appointment</button>
        </div>
      </div>
      <div className="patient-stat-grid">
        <article><small>Active appointment</small><strong>{appointments.filter(item => statusOf(item) === 'Upcoming').length}</strong></article>
        <article><small>Completed visits</small><strong>{appointments.filter(item => statusOf(item) === 'Completed').length}</strong></article>
        <article><small>Pending requests</small><strong>{waitingCount}</strong></article>
      </div>
      {loadError && <p className="patient-dashboard-error" role="alert">{loadError} <button type="button" onClick={() => void refreshAppointments(true)}>Try again</button></p>}
      {atLimit && <p className="dash-limit">You have {waitingCount} appointment requests waiting for approval. You can book once again when the clinic approves your existing appointment.</p>}

      {loading ? <section className="dash-upcoming dash-upcoming-empty"><p>Loading your appointments…</p></section> : nextAppointment ? <section className="dash-upcoming">
        <div className="dash-upcoming-head">
          <h2>Next Appointment</h2>
          <span className={`dash-badge ${statusOf(nextAppointment).toLowerCase()}`}>{statusOf(nextAppointment)}</span>
        </div>
        <p className="dash-ref">Ref #{nextAppointment.reference} • {formatDay(nextAppointment.dateKey, 'long')} at {nextAppointment.slot}</p>
        <p className="dash-branch">Branch: {nextAppointment.branchName}</p>
        {nextAppointment.serviceName && <p className="dash-branch">{nextAppointment.serviceName}{nextAppointment.doctorName ? ` · ${nextAppointment.doctorName}` : ''}</p>}
        {nextAppointment.pendingChangeId && <p className="patient-dashboard-pending">A change request is waiting for clinic review.</p>}
        <div className="dash-actions">
          <button type="button" className="dash-primary" onClick={() => navigate(`/appointment/${nextAppointment.reference}`)}>View Details</button>
          {!nextAppointment.pendingChangeId && <button type="button" className="dash-outline" onClick={() => reschedule(nextAppointment)}>{nextAppointment.status === 'Requested' ? 'Reschedule' : 'Request reschedule'}</button>}
          {nextAppointment.status === 'Requested' && <button type="button" className="dash-danger" onClick={() => setToCancel(nextAppointment)}>Cancel</button>}
        </div>
      </section> : <section className="dash-upcoming dash-upcoming-empty">
        <h2>No upcoming appointment</h2>
        <p className="dash-branch">Book a visit at any MediCare branch to see it here.</p>
      </section>}

      <div className="dash-columns">
        <section aria-labelledby="other-title">
          <h2 className="dash-history-title" id="other-title">Upcoming Appointments</h2>
          {otherUpcoming.length === 0 ? <div className="dash-upcoming-item dash-upcoming-none"><p className="dash-branch">No other upcoming appointments.</p></div> : <div className="dash-upcoming-list">
            {otherUpcoming.map(item => <article className="dash-upcoming-item" key={item.reference}>
              <p className="dash-ref">Ref #{item.reference} • {formatDay(item.dateKey, 'short')} at {item.slot}</p>
              <p className="dash-branch">Branch: {item.branchName}{item.serviceName ? ` · ${item.serviceName}` : ''}</p>
              {item.pendingChangeId && <p className="patient-dashboard-pending">Change request pending</p>}
              <div className="dash-actions">
                <button type="button" className="dash-primary" onClick={() => navigate(`/appointment/${item.reference}`)}>View Details</button>
                {!item.pendingChangeId && <button type="button" className="dash-outline" onClick={() => reschedule(item)}>{item.status === 'Requested' ? 'Reschedule' : 'Request change'}</button>}
                {item.status === 'Requested' && <button type="button" className="dash-danger" onClick={() => setToCancel(item)}>Cancel</button>}
              </div>
            </article>)}
          </div>}
        </section>

        <section aria-labelledby="history-title">
          <h2 className="dash-history-title" id="history-title">Appointment History</h2>
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead><tr><th>Booking Ref</th><th>Clinic Branch</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={4} className="dash-empty">Loading appointment history…</td></tr> : history.length === 0 ? <tr><td colSpan={4} className="dash-empty">No completed or cancelled appointments yet.</td></tr> : history.map(item => {
                  const status = statusOf(item);
                  return <tr key={item.reference}>
                    <td><strong>#{item.reference}</strong></td>
                    <td className="dash-wrap">{item.branchName}<span className="dash-sub">{formatDay(item.dateKey, 'short')} • {item.slot}</span></td>
                    <td><span className={`dash-badge ${status.toLowerCase()}`}>{status}</span></td>
                    <td><Link to={`/appointment/${item.reference}`} className="dash-link">View Details</Link></td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
    <ConfirmDialog
      open={toCancel !== null}
      title="Cancel this appointment?"
      confirmLabel="Cancel appointment"
      cancelLabel="Keep appointment"
      onConfirm={confirmCancel}
      onCancel={() => setToCancel(null)}>{toCancel && <div className="cancel-details">
        <p><span>Ref</span><strong>#{toCancel.reference}</strong></p>
        <p><span>Date</span><strong>{formatDay(toCancel.dateKey, 'long')}</strong></p>
        <p><span>Time</span><strong>{toCancel.slot}</strong></p>
        <p className="cancel-warning">This can't be undone.</p>
      </div>}</ConfirmDialog>
  </div>;
}
