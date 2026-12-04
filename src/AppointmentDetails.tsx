import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarDays, Clock3, MapPin, Stethoscope } from 'lucide-react';
import { ApiError } from './api';
import { cancelAppointment, fetchAppointment, fetchAppointmentChanges, formatDay, requestAppointmentChange, statusOf } from './AppointmentsStore';
import type { Appointment, AppointmentChange } from './AppointmentsStore';
import './Dashboard.css';
import './PatientPortal.css';
import './PatientPortalFigma.css';

export function AppointmentDetails() {
  const { reference } = useParams();
  const navigate = useNavigate();
  const [appointment, setAppointment] = useState<Appointment | null>(null);
  const [changes, setChanges] = useState<AppointmentChange[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancelRequest, setCancelRequest] = useState(false);
  const [reason, setReason] = useState('');

  const refresh = async () => {
    if (!reference) return;
    setLoading(true); setError('');
    try {
      const [record, history] = await Promise.all([fetchAppointment(reference), fetchAppointmentChanges(reference)]);
      setAppointment(record); setChanges(history);
    } catch {
      setError('Appointment details could not be loaded.');
    } finally { setLoading(false); }
  };
  useEffect(() => { void refresh(); }, [reference]);

  const cancelRequested = async () => {
    if (!appointment) return;
    setSaving(true); setError('');
    try { await cancelAppointment(appointment.reference); setCancelConfirm(false); await refresh(); }
    catch (failure) { setError(failure instanceof ApiError ? failure.message : 'The appointment could not be cancelled.'); }
    finally { setSaving(false); }
  };

  const submitCancelRequest = async () => {
    if (!appointment || !reason.trim() || saving) return;
    setSaving(true); setError('');
    try {
      await requestAppointmentChange(appointment.reference, { kind: 'cancellation', reason: reason.trim() });
      setCancelRequest(false); setReason(''); await refresh();
    } catch (failure) { setError(failure instanceof ApiError ? failure.message : 'The cancellation request could not be sent.'); }
    finally { setSaving(false); }
  };

  if (loading && !appointment) return <main className="patient-details-page"><p className="patient-state">Loading appointment details…</p></main>;
  if (!appointment) return <main className="patient-details-page"><section className="patient-details-card"><h1>Appointment unavailable</h1><p>{error || 'We could not find this appointment.'}</p><Link to="/dashboard">Return to dashboard</Link></section></main>;
  const status = statusOf(appointment);
  const isRequested = status === 'Requested';
  const isUpcoming = status === 'Upcoming';
  const pendingChange = changes.find(item => item.id === appointment.pendingChangeId && item.status === 'pending');
  const modernAppointment = Boolean(appointment.serviceId && appointment.doctorId);

  return <main className="patient-details-page">
    <div className="patient-details-wrap"><Link to="/dashboard" className="patient-back-link"><ArrowLeft size={16} /> Patient dashboard</Link>
      <section className="patient-details-card">
        <div className="patient-details-heading"><div><span className="patient-eyebrow">Appointment details</span><h1>Reference #{appointment.reference}</h1></div><span className={`patient-status ${status.toLowerCase()}`}>{status}</span></div>
        {error && <p className="patient-alert" role="alert">{error}</p>}
        <div className="patient-detail-grid">
          <div className="patient-detail-item"><CalendarDays /><span><small>Date</small><strong>{formatDay(appointment.dateKey, 'full')}</strong></span></div>
          <div className="patient-detail-item"><Clock3 /><span><small>Time</small><strong>{appointment.slot}</strong></span></div>
          <div className="patient-detail-item"><MapPin /><span><small>Clinic branch</small><strong>{appointment.branchName}</strong><small>{appointment.branchAddress}</small><small>{appointment.branchPhone}</small></span></div>
          <div className="patient-detail-item"><Stethoscope /><span><small>Service and provider</small><strong>{appointment.serviceName || 'Historical appointment'}</strong><small>{appointment.doctorName || (appointment.doctorPreference === 'noPreference' ? 'Doctor assigned by clinic' : 'Provider information unavailable')}</small>{typeof appointment.durationMinutes === 'number' && <small>{appointment.durationMinutes} minutes</small>}</span></div>
        </div>
        <div className="patient-details-section"><span className="patient-eyebrow">Patient information</span><strong>{appointment.fullName}</strong><span>{appointment.email} · {appointment.phone}</span><p>{appointment.reason || 'No visit note provided.'}</p></div>
        {pendingChange && <div className="patient-pending-panel"><strong>{pendingChange.kind === 'cancellation' ? 'Cancellation' : 'Reschedule'} request under review</strong><span>Your appointment remains {formatDay(appointment.dateKey, 'short')} at {appointment.slot} until the clinic makes a decision.</span><small>Reason: {pendingChange.reason}</small></div>}
        {changes.length > 0 && <section className="patient-change-history"><h2>Request history</h2>{changes.map(change => <article key={change.id}><div><strong>{change.kind === 'cancellation' ? 'Cancellation request' : change.kind === 'directReschedule' ? 'Rescheduled appointment' : 'Reschedule request'}</strong><span className={`patient-change-state ${change.status}`}>{change.status}</span></div><p>{change.reason || 'No reason supplied.'}</p>{change.preferredDateKey && <small>Requested: {formatDay(change.preferredDateKey, 'short')} at {change.preferredSlot}</small>}{change.decisionNote && <small>Clinic note: {change.decisionNote}</small>}</article>)}</section>}
        {(isRequested || isUpcoming) && <div className="patient-detail-actions">
          {isRequested && <>
            {modernAppointment ? <button className="patient-button secondary" onClick={() => navigate('/book', { state: { reschedule: appointment.reference } })}>Reschedule</button> : <p className="patient-note">This older appointment can be reviewed by the clinic. Online rescheduling is available for appointments created with the current booking flow.</p>}
            <button className="patient-button danger" onClick={() => setCancelConfirm(true)}>Cancel appointment</button>
          </>}
          {isUpcoming && !pendingChange && <>
            {modernAppointment && <button className="patient-button secondary" onClick={() => navigate('/book', { state: { requestReference: appointment.reference } })}>Request reschedule</button>}
            <button className="patient-button secondary" onClick={() => { setCancelRequest(true); setReason(''); }}>Request cancellation</button>
          </>}
        </div>}
        {!isRequested && !isUpcoming && <p className="patient-note">This appointment is {status.toLowerCase()} and can no longer be changed.</p>}
      </section>
    </div>
    {cancelConfirm && <div className="patient-modal-backdrop" role="presentation"><section className="patient-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-title"><h2 id="cancel-title">Cancel this appointment?</h2><p>The reservation for the selected doctor will be released if cancellation succeeds.</p><div className="patient-modal-actions"><button className="patient-button secondary" disabled={saving} onClick={() => setCancelConfirm(false)}>Keep appointment</button><button className="patient-button danger" disabled={saving} onClick={() => void cancelRequested()}>{saving ? 'Cancelling…' : 'Cancel appointment'}</button></div></section></div>}
    {cancelRequest && <div className="patient-modal-backdrop" role="presentation"><section className="patient-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-request-title"><h2 id="cancel-request-title">Request cancellation</h2><p>Your appointment stays active until the clinic reviews your request.</p><label>Reason for cancellation<textarea autoFocus maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label><div className="patient-modal-actions"><button className="patient-button secondary" disabled={saving} onClick={() => setCancelRequest(false)}>Back</button><button className="patient-button" disabled={!reason.trim() || saving} onClick={() => void submitCancelRequest()}>{saving ? 'Sending…' : 'Send request'}</button></div></section></div>}
  </main>;
}
