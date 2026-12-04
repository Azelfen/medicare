import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, MapPin, Search, Stethoscope } from 'lucide-react';
import { useAuth } from './AuthContext';
import { useBranches } from './BranchProvide';
import type { Branch } from './BranchesData';
import { ApiError } from './api';
import { createPatientBooking, fetchAppointment, fetchMyAppointments, formatDay, requestAppointmentChange } from './AppointmentsStore';
import type { Appointment } from './AppointmentsStore';
import { fetchActiveServicesForBooking, fetchServiceAssignmentForBooking } from './ServiceStore';
import type { ClinicService } from './ServiceStore';
import { fetchSchedule } from './ScheduleStore';
import type { DoctorBookableSlot } from './ScheduleStore';
import { fetchDoctorSlots } from './ScheduleStore';
import { doctorHasConfiguredAvailability, fetchDoctorsForBranch } from './doctorstorage';
import type { Doctor } from './doctorstorage';
import { calendarDateKey, manilaDateKey } from './ManilaTime';
import './PatientPortal.css';
import { usePatientPortalHeader } from './PatientPortalShell';
import './PatientPortalFigma.css';

type Step = 1 | 2 | 3 | 4 | 5;
type FlowState = { branch?: Branch; doctor?: Doctor; reschedule?: string; requestReference?: string } | null;
type EligibleBranch = Branch & { availableDoctorCount: number };
interface Details { fullName: string; email: string; phone: string; reason: string }
const progress = [20, 40, 60, 80, 100];
const monthKey = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
const keyForParts = (year: number, month: number, day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const dateFromKey = (value: string) => { const [year, month, day] = value.split('-').map(Number); return new Date(year, month - 1, day); };
function monthCells(key: string): (string | null)[] {
  const [year, month] = key.split('-').map(Number);
  const first = new Date(year, month - 1, 1);
  const blanks = Array(first.getDay()).fill(null) as null[];
  return [...blanks, ...Array.from({ length: new Date(year, month, 0).getDate() }, (_, index) => keyForParts(year, month, index + 1))];
}

export function Booking() {
  const { user, saveContact } = useAuth();
  const setPortalHeader = usePatientPortalHeader();
  const { branches } = useBranches();
  const location = useLocation();
  const navigate = useNavigate();
  const incoming = location.state as FlowState;
  const requestReference = incoming?.requestReference;
  const directReschedule = incoming?.reschedule;
  const initialDate = new Date(`${manilaDateKey()}T12:00:00`);
  initialDate.setDate(initialDate.getDate() + 1);
  const [step, setStep] = useState<Step>(1);
  const [services, setServices] = useState<ClinicService[]>([]);
  const [serviceQuery, setServiceQuery] = useState('');
  const [service, setService] = useState<ClinicService | null>(null);
  const [branchOptions, setBranchOptions] = useState<EligibleBranch[]>([]);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [preferredBranchId, setPreferredBranchId] = useState('');
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [dateKey, setDateKey] = useState(calendarDateKey(initialDate));
  const [viewMonth, setViewMonth] = useState(monthKey(initialDate));
  const [slots, setSlots] = useState<DoctorBookableSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState('');
  const [details, setDetails] = useState<Details>({ fullName: user?.name ?? '', email: user?.email ?? '', phone: user?.phone ?? '', reason: '' });
  const [changeReason, setChangeReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [reference, setReference] = useState('');
  const [assignedDoctorName, setAssignedDoctorName] = useState('');
  const [pendingAppointments, setPendingAppointments] = useState<Appointment[]>([]);

  useEffect(() => {
    const stepLabels = ['Select a service', 'Select a branch', 'Choose a doctor', 'Select date and time', 'Patient details and review'];
    setPortalHeader({
      pathname: location.pathname,
      title: success ? 'Appointment Details' : 'Book an Appointment',
      subtitle: success ? 'Your appointment request' : `Step ${step} of 5 • ${stepLabels[step - 1]}`
    });
    return () => setPortalHeader(null);
  }, [location.pathname, setPortalHeader, step, success]);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    fetchActiveServicesForBooking().then(async list => {
      if (alive) setServices(list.filter(item => Number.isInteger(item.durationMinutes) && item.durationMinutes > 0 && item.durationMinutes <= 120));
    }).catch(() => { if (alive) setError('We could not load available services. Please refresh and try again.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const referenceToLoad = requestReference ?? directReschedule;
    if (!referenceToLoad || services.length === 0) return;
    let alive = true;
    fetchAppointment(referenceToLoad).then(appointment => {
      if (!alive) return;
      const existingService = services.find(item => item.id === appointment.serviceId);
      const existingBranch = branches.find(item => item.id === appointment.branchId);
      if (!existingService || !existingBranch) {
        setError('This appointment cannot be changed online because its current service or branch is unavailable.');
        return;
      }
      setService(existingService); setPreferredBranchId(existingBranch.id);
      setDateKey(appointment.dateKey); setViewMonth(appointment.dateKey.slice(0, 7));
      setDetails(current => ({ ...current, fullName: appointment.fullName, email: appointment.email, phone: appointment.phone }));
      setChangeReason(''); setStep(2);
    }).catch(() => { if (alive) setError('We could not load the appointment to change.'); });
    return () => { alive = false; };
  }, [requestReference, directReschedule, services, branches]);

  useEffect(() => {
    if (!service) return;
    let alive = true;
    setLoading(true); setError(''); setBranchOptions([]); setBranch(null); setDoctors([]); setDoctorId(null);
    Promise.all(branches.map(async candidate => {
      const [schedule, assignment, branchDoctors] = await Promise.all([
        fetchSchedule(candidate.id),
        fetchServiceAssignmentForBooking(service.id, candidate.id),
        fetchDoctorsForBranch(candidate.id)
      ]);
      if (!schedule.hoursConfigured || !assignment?.enabled) return null;
      const eligibleDoctors = branchDoctors.filter(item => item.active
        && item.branchId === candidate.id
        && doctorHasConfiguredAvailability(item)
      );
      return eligibleDoctors.length ? { ...candidate, availableDoctorCount: eligibleDoctors.length } : null;
    })).then(options => {
      if (!alive) return;
      const available = options.filter((item): item is EligibleBranch => item !== null);
      setBranchOptions(available);
      const preferred = available.find(item => item.id === (preferredBranchId || incoming?.branch?.id));
      if (preferred) setBranch(preferred);
    }).catch(() => {
      if (alive) setError('We could not verify branch eligibility. Please try again.');
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [service?.id, branches, incoming?.branch?.id, preferredBranchId]);

  useEffect(() => {
    if (!branch || !service) return;
    let alive = true;
    setLoading(true); setError(''); setDoctors([]); setDoctorId(null);
    Promise.all([fetchServiceAssignmentForBooking(service.id, branch.id), fetchDoctorsForBranch(branch.id)])
      .then(([assignment, branchDoctors]) => {
        if (!alive) return;
        const eligible = assignment?.enabled
          ? branchDoctors.filter(item => item.active && item.branchId === branch.id && doctorHasConfiguredAvailability(item))
          : [];
        setDoctors(eligible);
        const preferred = incoming?.doctor?.id;
        if (preferred && eligible.some(item => item.id === preferred)) setDoctorId(preferred);
      }).catch(() => { if (alive) setError('We could not load doctors for this branch. Please try again.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [branch?.id, service?.id, incoming?.doctor?.id]);

  useEffect(() => {
    if (!branch || !service || doctors.length === 0) { setSlots([]); return; }
    let alive = true;
    setLoading(true); setError(''); setSlots([]); setSelectedSlot('');
    fetchDoctorSlots(branch.id, dateKey, service.durationMinutes, doctors)
      .then(list => { if (alive) setSlots(list); })
      .catch(() => { if (alive) setError('Availability could not be loaded. Choose another date or refresh.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [branch?.id, service?.id, service?.durationMinutes, dateKey, doctors]);

  useEffect(() => {
    fetchMyAppointments().then(list => setPendingAppointments(list.filter(item => item.status === 'Requested'))).catch(() => undefined);
  }, []);

  const visibleServices = useMemo(() => services.filter(item => `${item.name} ${item.description}`.toLowerCase().includes(serviceQuery.toLowerCase())), [services, serviceQuery]);
  const activeDoctors = doctorId ? doctors.filter(item => item.id === doctorId) : doctors;
  const availableSlots = slots.filter(item => item.state === 'available' && item.doctorIds.some(id => activeDoctors.some(doctor => doctor.id === id)));
  const nextMonth = new Date(`${viewMonth}-01T12:00:00`); nextMonth.setMonth(nextMonth.getMonth() + 1);
  const earliest = new Date(`${manilaDateKey()}T12:00:00`); earliest.setDate(earliest.getDate() + 1);
  const latest = new Date(`${manilaDateKey()}T12:00:00`); latest.setDate(latest.getDate() + 60);
  const canContinue = step === 1 ? Boolean(service) : step === 2 ? Boolean(branch) : step === 3 ? true : step === 4 ? Boolean(selectedSlot) : Boolean(details.fullName.trim() && details.email.trim() && /^\d{10,11}$/.test(details.phone) && (!requestReference || changeReason.trim()));

  const chooseService = (item: ClinicService) => { setService(item); setStep(2); setError(''); };
  const chooseBranch = (item: Branch) => { setBranch(item); setStep(3); setError(''); };
  const moveStep = (next: Step) => { setError(''); setStep(next); };
  const updateCalendar = (offset: number) => { const date = new Date(`${viewMonth}-01T12:00:00`); date.setMonth(date.getMonth() + offset); setViewMonth(monthKey(date)); };
  const pickDate = (key: string) => {
    const selection = dateFromKey(key);
    if (selection < earliest || selection > latest) return;
    setDateKey(key);
  };

  const submit = async () => {
    if (submitting || !service || !branch || !selectedSlot) return;
    setSubmitting(true); setError('');
    try {
      let result: Appointment | null = null;
      let changeId = '';
      if (requestReference) {
        changeId = await requestAppointmentChange(requestReference, {
          kind: 'reschedule', reason: changeReason.trim(), dateKey,
          slot: selectedSlot, preferredDoctorId: doctorId
        });
        setReference(requestReference);
        setSuccess(true);
      } else {
        result = await createPatientBooking({
          branchId: branch.id, serviceId: service.id, preferredDoctorId: doctorId,
          dateKey, slot: selectedSlot, fullName: details.fullName, email: details.email,
          phone: details.phone, reason: details.reason, rescheduleReference: directReschedule,
          rescheduleReason: directReschedule ? changeReason : undefined
        });
        setReference(result.reference);
        setAssignedDoctorName(result.doctorName ?? '');
        if (!user?.phone) void saveContact(details.phone);
        setSuccess(true);
      }
      void changeId;
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : failure instanceof Error ? failure.message : 'We could not save this appointment. Please try again.');
    } finally { setSubmitting(false); }
  };

  if (success) return <main className="patient-booking-page"><section className="patient-confirm-card">
    <div className="patient-success-mark"><Check size={30} /></div>
    <span className="patient-eyebrow">{requestReference ? 'Request sent' : 'Booking confirmed'}</span>
    <h1>{requestReference ? 'Your reschedule request was sent' : 'Your appointment request was sent'}</h1>
    <p>{requestReference ? 'The clinic will review your preferred change. Your current appointment remains in place until a decision is made.' : 'The clinic will review your appointment request. You can track the status from your dashboard.'}</p>
    <div className="patient-confirm-summary"><b>Reference #{reference}</b><span>{service?.name} · {branch?.name}</span><span>{formatDay(dateKey, 'long')} at {selectedSlot}</span>{assignedDoctorName && <span>Assigned doctor: {assignedDoctorName}</span>}</div>
    <div className="patient-action-row"><button className="patient-button secondary" onClick={() => navigate(`/appointment/${reference}`)}>View details</button><button className="patient-button" onClick={() => navigate('/dashboard')}>Back to dashboard</button></div>
  </section></main>;

  return <main className="patient-booking-page">
    <header className="patient-booking-top"><button className="patient-back-link" onClick={() => step === 1 ? navigate('/dashboard') : moveStep((step - 1) as Step)}><ArrowLeft size={16} /> Back</button><strong>MediCare <span>Appointment Booking</span></strong><span className="patient-step-count">Step {step} of 5</span></header>
    <section className="patient-booking-card">
      <div className="patient-progress"><span style={{ width: `${progress[step - 1]}%` }} /></div>
      <div className="patient-step-labels">{['Service', 'Branch', 'Doctor', 'Date & Time', 'Review'].map((label, index) => <span key={label} className={step === index + 1 ? 'current' : step > index + 1 ? 'done' : ''}>{index + 1}. {label}</span>)}</div>
      {error && <p className="patient-alert" role="alert">{error}</p>}

      {step === 1 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 1 · Find the right care</span><h1>Select a service</h1><p>Choose the service for your visit. Appointment length is shown for each service.</p></div>
        <label className="patient-search"><Search size={18} /><input value={serviceQuery} onChange={event => setServiceQuery(event.target.value)} placeholder="Search services" /></label>
        {loading ? <p className="patient-state">Loading available services…</p> : visibleServices.length ? <div className="patient-service-grid">{visibleServices.map(item => <button key={item.id} className={`patient-service-card ${service?.id === item.id ? 'selected' : ''}`} onClick={() => chooseService(item)}>
          <span className="patient-service-icon"><Stethoscope size={21} /></span><span className="patient-card-title">{item.name}</span><span className="patient-card-copy">{item.description || 'Care from our clinic team.'}</span><span className="patient-card-meta"><Clock3 size={15} /> {item.durationMinutes} minutes</span><span className="patient-card-arrow"><ArrowRight size={17} /></span>
        </button>)}</div> : <p className="patient-state">No active services are available to book right now.</p>}
        {pendingAppointments.length >= 2 && <p className="patient-note">You have two requests waiting for approval. You can book again after the clinic reviews one.</p>}
      </section>}

      {step === 2 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 2 · Choose a location</span><h1>Select a branch</h1><p>{service ? `Showing branches that offer ${service.name}.` : 'Choose a service first.'}</p></div>
        {!service ? <p className="patient-state">Choose a service first.</p> : loading ? <p className="patient-state">Checking branch availability…</p> : branchOptions.length ? <div className="patient-branch-grid">{branchOptions.map(item => <article key={item.id} className={`patient-directory-card patient-booking-branch ${branch?.id === item.id ? 'selected' : ''}`}><div><h2>{item.name}</h2><p><MapPin size={16}/>{item.address}</p><small>{item.availableDoctorCount} {item.availableDoctorCount === 1 ? 'doctor' : 'doctors'} available</small></div><button type="button" className="patient-button" aria-pressed={branch?.id === item.id} onClick={() => chooseBranch(item)}>Select Branch</button></article>)}</div> : error ? <p className="patient-alert" role="alert">{error}</p> : <p className="patient-state">This service is not currently bookable at any branch with configured hours and eligible doctors.</p>}
      </section>}

      {step === 3 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 3 · Your care team</span><h1>Choose a doctor</h1><p>Select a qualified doctor or let MediCare assign an available doctor for this service.</p></div>
        {branch && <div className="patient-context-chip"><MapPin size={15} /> {branch.name} <span>·</span> {service?.name}</div>}
        <div className="patient-doctor-grid"><button className={`patient-doctor-card preference ${doctorId === null ? 'selected' : ''}`} onClick={() => setDoctorId(null)}><span className="patient-doctor-avatar"><Stethoscope size={20} /></span><strong>No Preference</strong><span>Assign the first qualified doctor available for your selected time.</span><i>{doctorId === null && <Check size={15} />}</i></button>
          {doctors.map(item => <button key={item.id} className={`patient-doctor-card ${doctorId === item.id ? 'selected' : ''}`} onClick={() => setDoctorId(item.id)}><span className="patient-doctor-avatar"><Stethoscope size={20} /></span><strong>{item.name}</strong><span>{item.specialty}</span><small>Availability is checked for your full appointment duration.</small><i>{doctorId === item.id && <Check size={15} />}</i></button>)}</div>
        {!loading && !doctors.length && <p className="patient-state">No qualified doctors with configured availability are currently listed for this branch.</p>}
        <div className="patient-step-actions"><button className="patient-button secondary" onClick={() => moveStep(2)}>Back</button><button className="patient-button" disabled={!doctors.length} onClick={() => moveStep(4)}>Continue <ArrowRight size={16} /></button></div>
      </section>}

      {step === 4 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 4 · Find a time</span><h1>Select date and time</h1><p>Appointments start on the hour. Dates are shown in Manila time.</p></div>
        {branch && <div className="patient-context-chip"><MapPin size={15} /> {branch.name} <span>·</span> {service?.durationMinutes} min</div>}
        <div className="patient-date-time-layout"><div className="patient-calendar">
          <div className="patient-calendar-head"><button aria-label="Previous month" disabled={monthKey(earliest) >= viewMonth} onClick={() => updateCalendar(-1)}><ChevronLeft /></button><strong>{new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(`${viewMonth}-01T12:00:00`))}</strong><button aria-label="Next month" disabled={monthKey(latest) < viewMonth} onClick={() => updateCalendar(1)}><ChevronRight /></button></div>
          <div className="patient-calendar-grid weekdays">{['Su','Mo','Tu','We','Th','Fr','Sa'].map(day => <span key={day}>{day}</span>)}</div>
          <div className="patient-calendar-grid">{monthCells(viewMonth).map((key, index) => key ? <button key={key} disabled={dateFromKey(key) < earliest || dateFromKey(key) > latest} className={dateKey === key ? 'selected' : ''} onClick={() => pickDate(key)}>{Number(key.slice(-2))}</button> : <span key={`empty-${index}`} />)}</div>
          <p className="patient-calendar-note"><CalendarDays size={14} /> Booking window: tomorrow through 60 days ahead.</p>
        </div><div className="patient-times">
          <h2>Available times</h2><p>{formatDay(dateKey, 'long')}</p>
          {loading ? <p className="patient-state">Checking doctor and branch availability…</p> : availableSlots.length ? <div className="patient-time-grid">{slots.map(slot => {
            const available = slot.state === 'available' && slot.doctorIds.some(id => activeDoctors.some(doctor => doctor.id === id));
            return <button key={slot.label} disabled={!available} className={selectedSlot === slot.label ? 'selected' : ''} onClick={() => setSelectedSlot(slot.label)}>{slot.label}</button>;
          })}</div> : <p className="patient-state">No appointment times are available on this date. Try another date.</p>}
          <span className="patient-doctor-note">{doctorId ? `Availability for ${doctors.find(item => item.id === doctorId)?.name}` : 'A qualified doctor will be assigned when you confirm.'}</span>
        </div></div>
        <div className="patient-step-actions"><button className="patient-button secondary" onClick={() => moveStep(3)}>Back</button><button className="patient-button" disabled={!selectedSlot || loading} onClick={() => moveStep(5)}>Continue <ArrowRight size={16} /></button></div>
      </section>}

      {step === 5 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 5 · Review your visit</span><h1>Patient details &amp; review</h1><p>Confirm your contact information and appointment selection.</p></div>
        <div className="patient-review-layout"><form className="patient-details-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <label>Full name<input required maxLength={100} value={details.fullName} onChange={event => setDetails(current => ({ ...current, fullName: event.target.value }))} /></label>
          <label>Email address<input required type="email" readOnly value={details.email} /></label>
          <label>Contact number<input required inputMode="numeric" pattern="[0-9]{10,11}" maxLength={11} value={details.phone} onChange={event => setDetails(current => ({ ...current, phone: event.target.value.replace(/\D/g, '') }))} /></label>
          <label>Reason for visit <span className="optional">Optional</span><textarea maxLength={500} value={details.reason} onChange={event => setDetails(current => ({ ...current, reason: event.target.value }))} placeholder="Share a short note for the clinic" /></label>
          {(directReschedule || requestReference) && <label>{requestReference ? 'Reason for reschedule request' : 'Reason for rescheduling'}<textarea required maxLength={500} value={changeReason} onChange={event => setChangeReason(event.target.value)} placeholder="Please tell the clinic why you need to change this appointment" /></label>}
          <div className="patient-step-actions"><button type="button" className="patient-button secondary" onClick={() => moveStep(4)}>Back</button><button type="submit" className="patient-button" disabled={!canContinue || submitting}>{submitting ? 'Saving…' : requestReference ? 'Send request' : directReschedule ? 'Confirm reschedule' : 'Confirm appointment'} <Check size={16} /></button></div>
        </form><aside className="patient-review-card"><span className="patient-eyebrow">Appointment summary</span><h2>{service?.name}</h2><div><Clock3 size={16} /><span>{service?.durationMinutes} minutes</span></div><div><MapPin size={16} /><span>{branch?.name}<small>{branch?.address}</small></span></div><div><CalendarDays size={16} /><span>{formatDay(dateKey, 'long')}<small>{selectedSlot}</small></span></div><div><Stethoscope size={16} /><span>{doctorId ? doctors.find(item => item.id === doctorId)?.name : 'No Preference'}<small>{doctorId ? doctors.find(item => item.id === doctorId)?.specialty : 'Qualified doctor assigned upon booking'}</small></span></div><p>Your appointment will be submitted as a request for clinic review.</p></aside></div>
      </section>}
    </section>
    <footer className="patient-booking-foot">MediCare Clinic · Your health, our priority</footer>
  </main>;
}
