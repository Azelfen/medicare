import { useEffect, useMemo, useRef, useState } from 'react';
import { FirebaseError } from 'firebase/app';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, MapPin, Phone, Search, Stethoscope } from 'lucide-react';
import { useAuth } from './AuthContext';
import { useBranches } from './BranchProvide';
import type { Branch } from './BranchesData';
import { ApiError } from './api';
import { createPatientBooking, fetchAppointment, fetchMyAppointments, formatDay, requestAppointmentChange } from './AppointmentsStore';
import type { Appointment } from './AppointmentsStore';
import { fetchActiveServicesForBooking, fetchServiceAssignmentForBooking } from './ServiceStore';
import type { ClinicService } from './ServiceStore';
import { fetchClosedDateLedgers, fetchDoctorSlots, fetchSchedule, hourlySlotLabels } from './ScheduleStore';
import type { ClosedDate, DoctorBookableSlot, Schedule } from './ScheduleStore';
import { doctorCanCoverReservation, doctorHasConfiguredAvailability, fetchDoctorUnavailableDateKeys, fetchDoctorsForBranch } from './doctorstorage';
import type { Doctor } from './doctorstorage';
import { bookingDateError, hourlyBookingStartLabels, isOperatingDay, manilaDateKey, weekdayForDateKey } from './ManilaTime';
import type { ClinicWeekday } from './ManilaTime';
import './PatientPortal.css';
import { usePatientPortalHeader } from './PatientPortalShell';
import './PatientPortalFigma.css';

type Step = 1 | 2 | 3 | 4 | 5;
type FlowState = { branch?: Branch; doctor?: Doctor; reschedule?: string; requestReference?: string } | null;
type EligibleBranch = Branch;
type AvailabilityLoadState = { key: string; status: 'loading' | 'ready' | 'error'; slots: DoctorBookableSlot[] };
type CalendarLoadState = { key: string; status: 'ready' | 'error'; availableDateKeys: string[]; doctorUnavailableDateKeys?: string[]; branchClosedDates?: ClosedDate[]; schedule?: Schedule };
interface Details { fullName: string; email: string; phone: string; reason: string }
const weekdayEntries: { key: ClinicWeekday; label: string }[] = [
  { key: 'monday', label: 'Monday' }, { key: 'tuesday', label: 'Tuesday' },
  { key: 'wednesday', label: 'Wednesday' }, { key: 'thursday', label: 'Thursday' },
  { key: 'friday', label: 'Friday' }, { key: 'saturday', label: 'Saturday' },
  { key: 'sunday', label: 'Sunday' }
];
const progress = [20, 40, 60, 80, 100];
const monthKey = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
const keyForParts = (year: number, month: number, day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const offsetDateKey = (value: string, offset: number) => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10);
};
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
  const rescheduleFlow = Boolean(requestReference || directReschedule);
  const branchFirst = Boolean(incoming?.branch?.id && !requestReference && !directReschedule);
  const initialDateKey = offsetDateKey(manilaDateKey(), 1);
  const [step, setStep] = useState<Step>(rescheduleFlow ? 4 : 1);
  const [rescheduleLoading, setRescheduleLoading] = useState(rescheduleFlow);
  const [services, setServices] = useState<ClinicService[]>([]);
  const [serviceQuery, setServiceQuery] = useState('');
  const [service, setService] = useState<ClinicService | null>(null);
  const [branchOptions, setBranchOptions] = useState<EligibleBranch[]>([]);
  const [branch, setBranch] = useState<Branch | null>(incoming?.branch ?? null);
  const [preferredBranchId, setPreferredBranchId] = useState(incoming?.branch?.id ?? '');
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [rescheduleDoctorId, setRescheduleDoctorId] = useState<string | null | undefined>(undefined);
  const [dateKey, setDateKey] = useState(initialDateKey);
  const [viewMonth, setViewMonth] = useState(initialDateKey.slice(0, 7));
  const [availability, setAvailability] = useState<AvailabilityLoadState | null>(null);
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [calendarAvailability, setCalendarAvailability] = useState<CalendarLoadState | null>(null);
  const [calendarRetry, setCalendarRetry] = useState(0);
  const [openDateTooltipKey, setOpenDateTooltipKey] = useState('');
  const [selectedSlot, setSelectedSlot] = useState('');
  const [details, setDetails] = useState<Details>({ fullName: user?.name ?? '', email: user?.email ?? '', phone: user?.phone ?? '', reason: '' });
  const [changeReason, setChangeReason] = useState('');
  const [rescheduleAppointmentStatus, setRescheduleAppointmentStatus] = useState<Appointment['status'] | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [reference, setReference] = useState('');
  const [assignedDoctorName, setAssignedDoctorName] = useState('');
  const [pendingAppointments, setPendingAppointments] = useState<Appointment[]>([]);
  const doctorIdRef = useRef<string | null>(null);
  const doctorAvailabilityKey = JSON.stringify(doctors.map(doctor => ({
    id: doctor.id,
    active: doctor.active,
    branchId: doctor.branchId,
    availabilityWindows: doctor.availabilityWindows
  })));
  const availabilityBranchId = branch?.id ?? '';
  const availabilityServiceId = service?.id ?? '';
  const availabilityDuration = service?.durationMinutes ?? 0;
  const availabilityQueryKey = JSON.stringify([availabilityBranchId, availabilityServiceId, availabilityDuration, dateKey, doctorAvailabilityKey]);
  const manilaTodayKey = manilaDateKey();
  const earliestDateKey = offsetDateKey(manilaTodayKey, 1);
  const latestDateKey = offsetDateKey(manilaTodayKey, 60);
  const calendarQueryKey = JSON.stringify([
    availabilityBranchId, availabilityServiceId, availabilityDuration, doctorId,
    doctorAvailabilityKey, viewMonth, manilaTodayKey, calendarRetry
  ]);

  useEffect(() => {
    const stepLabels = ['Select a service', 'Select a branch', 'Choose a doctor', 'Select date and time', 'Patient details and review'];
    const displayStep = branchFirst && step === 1 ? 2 : step;
    const flowLabels = branchFirst ? ['Select a branch', 'Select a service', ...stepLabels.slice(2)] : stepLabels;
    setPortalHeader({
      pathname: location.pathname,
      title: success ? 'Appointment Details' : 'Book an Appointment',
      subtitle: success ? 'Your appointment request' : `Step ${displayStep} of 5 • ${flowLabels[displayStep - 1]}`
    });
    return () => setPortalHeader(null);
  }, [branchFirst, location.pathname, setPortalHeader, step, success]);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    fetchActiveServicesForBooking().then(async list => {
      const validServices = list.filter(item => Number.isInteger(item.durationMinutes) && item.durationMinutes > 0 && item.durationMinutes <= 120);
      if (!branchFirst || !incoming?.branch?.id) {
        if (alive) {
          setServices(validServices);
          if (rescheduleFlow && validServices.length === 0) {
            setError('No active services are available to continue this appointment change. Please contact the clinic.');
            setStep(1);
            setRescheduleLoading(false);
          }
        }
        return;
      }

      const selectedBranch = branches.find(item => item.id === incoming.branch?.id);
      if (!selectedBranch) {
        if (alive) {
          setBranch(null);
          setServices([]);
          setError('This branch is no longer available. Choose an active branch to continue.');
        }
        return;
      }
      if (alive) { setBranch(selectedBranch); setPreferredBranchId(selectedBranch.id); }

      const [schedule, branchDoctors] = await Promise.all([
        fetchSchedule(selectedBranch.id),
        fetchDoctorsForBranch(selectedBranch.id)
      ]);
      const eligibleDoctors = branchDoctors.filter(doctor => doctor.active
        && doctor.branchId === selectedBranch.id
        && doctorHasConfiguredAvailability(doctor));
      if (!schedule.hoursConfigured || eligibleDoctors.length === 0) {
        if (alive) setServices([]);
        return;
      }
      const branchServices = await Promise.all(validServices.map(async item => {
        const assignment = await fetchServiceAssignmentForBooking(item.id, selectedBranch.id);
        return assignment?.enabled ? item : null;
      }));
      if (alive) setServices(branchServices.filter((item): item is ClinicService => item !== null));
    }).catch(() => {
      if (alive) {
        setError('We could not load available services. Please refresh and try again.');
        if (rescheduleFlow) setRescheduleLoading(false);
      }
    })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [branchFirst, branches, incoming?.branch?.id, rescheduleFlow]);

  useEffect(() => {
    const referenceToLoad = requestReference ?? directReschedule;
    if (!referenceToLoad || services.length === 0) return;
    let alive = true;
    fetchAppointment(referenceToLoad).then(appointment => {
      if (!alive) return;
      const existingService = services.find(item => item.id === appointment.serviceId);
      const existingBranch = branches.find(item => item.id === appointment.branchId);
      if (!existingService) {
        setError('The service for this appointment is no longer active. Contact the clinic for help changing it.');
        setStep(1);
        setRescheduleLoading(false);
        return;
      }
      const selectedDoctorPreference = typeof appointment.preferredDoctorId === 'string'
        ? appointment.preferredDoctorId
        : appointment.doctorPreference === 'noPreference' ? null
          : typeof appointment.doctorId === 'string' ? appointment.doctorId : null;
      setRescheduleAppointmentStatus(appointment.status);
      setService(existingService); setPreferredBranchId(appointment.branchId);
      setRescheduleDoctorId(selectedDoctorPreference);
      setDateKey(appointment.dateKey); setViewMonth(appointment.dateKey.slice(0, 7));
      setDetails(current => ({ ...current, fullName: appointment.fullName, email: appointment.email, phone: appointment.phone }));
      setChangeReason('');
      if (!existingBranch) {
        setStep(2);
        setError('The original branch is no longer active. Choose an available branch or contact the clinic.');
        setRescheduleLoading(false);
        return;
      }
      setStep(2);
    }).catch(() => {
      if (alive) {
        setError('We could not load the appointment to change.');
        setRescheduleLoading(false);
      }
    });
    return () => { alive = false; };
  }, [requestReference, directReschedule, services, branches]);

  useEffect(() => {
    if (branchFirst) return;
    if (!service) return;
    let alive = true;
    setLoading(true); setError(''); setBranchOptions([]); setBranch(null); setDoctors([]); doctorIdRef.current = null; setDoctorId(null);
    Promise.all(branches.map(async candidate => {
      try {
        const [schedule, assignment] = await Promise.all([
          fetchSchedule(candidate.id),
          fetchServiceAssignmentForBooking(service.id, candidate.id)
        ]);
        if (!schedule.hoursConfigured || !assignment?.enabled) return { branch: null, failed: false };
        const branchDoctors = await fetchDoctorsForBranch(candidate.id);
        const eligibleDoctors = branchDoctors.filter(item => item.active
          && item.branchId === candidate.id
          && doctorHasConfiguredAvailability(item)
        );
        return { branch: eligibleDoctors.length ? candidate : null, failed: false };
      } catch (cause) {
        // One branch's unavailable or malformed records must not reject the
        // eligibility checks for every other active branch. Missing or denied
        // setup reads mean the branch is not bookable for this service.
        if (cause instanceof FirebaseError && ['permission-denied', 'not-found'].includes(cause.code)) {
          return { branch: null, failed: false };
        }
        return { branch: null, failed: true };
      }
    })).then(results => {
      if (!alive) return;
      const available = results.flatMap(result => result.branch ? [result.branch] : []);
      const hadFailures = results.some(result => result.failed);
      setBranchOptions(available);
      if (hadFailures) {
        setError('Some branches could not be checked. Available branches are shown; refresh and try again if your branch is missing.');
      }
      const preferred = available.find(item => item.id === (preferredBranchId || incoming?.branch?.id));
      if (preferred) setBranch(preferred);
      else if (rescheduleFlow && preferredBranchId) {
        setStep(2);
        setError('The original branch is not currently available for this service. Choose an available branch or contact the clinic.');
        setRescheduleLoading(false);
      }
    }).catch(() => {
      if (alive) {
        setError('We could not verify branch eligibility. Please try again.');
        if (rescheduleFlow) setRescheduleLoading(false);
      }
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [branchFirst, service, branches, incoming?.branch?.id, preferredBranchId, rescheduleFlow]);

  useEffect(() => {
    if (!branch || !service) return;
    let alive = true;
    setLoading(true); setError(''); setDoctors([]); doctorIdRef.current = null; setDoctorId(null);
    Promise.all([fetchServiceAssignmentForBooking(service.id, branch.id), fetchDoctorsForBranch(branch.id)])
      .then(([assignment, branchDoctors]) => {
        if (!alive) return;
        const eligible = assignment?.enabled
          ? branchDoctors.filter(item => item.active && item.branchId === branch.id && doctorHasConfiguredAvailability(item))
          : [];
        setDoctors(eligible);
        if (rescheduleFlow && rescheduleDoctorId !== undefined) {
          if (rescheduleDoctorId && !eligible.some(item => item.id === rescheduleDoctorId)) {
            doctorIdRef.current = null;
            setDoctorId(null);
            setStep(3);
            setError('The original doctor is no longer available for this branch and service. Choose another doctor or No Preference.');
          } else {
            doctorIdRef.current = rescheduleDoctorId;
            setDoctorId(rescheduleDoctorId);
            setStep(4);
            setError('');
          }
          setRescheduleLoading(false);
        } else {
          const preferred = incoming?.doctor?.id;
          if (preferred && eligible.some(item => item.id === preferred)) { doctorIdRef.current = preferred; setDoctorId(preferred); }
        }
      }).catch(() => {
        if (alive) {
          setError('We could not load doctors for this branch. Please try again.');
          if (rescheduleFlow) {
            setStep(3);
            setRescheduleLoading(false);
          }
        }
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [branch, service, incoming?.doctor?.id, rescheduleFlow, rescheduleDoctorId]);

  useEffect(() => {
    if (!availabilityBranchId || !availabilityServiceId || availabilityDuration < 1) return;
    const queryKey = calendarQueryKey;
    if (calendarAvailability?.key === queryKey) return;
    let alive = true;
    const loadCalendarAvailability = async () => {
      let schedule: Schedule | undefined;
      try {
        const [loadedSchedule, dateClosures] = await Promise.all([
          fetchSchedule(availabilityBranchId),
          fetchClosedDateLedgers(availabilityBranchId).catch((): ClosedDate[] => [])
        ]);
        schedule = loadedSchedule;
        const closureByDate = new Map<string, ClosedDate>();
        [...loadedSchedule.closedDates, ...dateClosures].forEach(closure => {
          const previous = closureByDate.get(closure.dateKey);
          closureByDate.set(closure.dateKey, { ...closure, reason: closure.reason || previous?.reason || '' });
        });
        const candidateDoctors = doctorId ? doctors.filter(doctor => doctor.id === doctorId) : doctors;
        const starts = loadedSchedule.hoursConfigured ? hourlySlotLabels(loadedSchedule, availabilityDuration) : [];
        const dateKeys = monthCells(viewMonth).filter((key): key is string => key !== null
          && bookingDateError(key) === null
          && loadedSchedule.hoursConfigured === true
          && isOperatingDay(key, loadedSchedule.operatingDays)
          && !loadedSchedule.closedDates.some(item => item.dateKey === key)
          && candidateDoctors.some(doctor => starts.some(start => doctorCanCoverReservation(
            doctor, availabilityBranchId, key, start, availabilityDuration
          ))));
        const availabilityByDate = await Promise.all(dateKeys.map(async key => {
          const dateSlots = await fetchDoctorSlots(availabilityBranchId, key, availabilityDuration, candidateDoctors, loadedSchedule);
          const doctorIdsForDate = new Set(candidateDoctors.map(doctor => doctor.id));
          return dateSlots.some(slot => slot.state === 'available' && slot.doctorIds.some(id => doctorIdsForDate.has(id))) ? key : null;
        }));
        const calendarDateKeys = monthCells(viewMonth).filter((key): key is string => key !== null && bookingDateError(key) === null);
        const unavailableDatesByDoctor = await Promise.all(candidateDoctors.map(doctor =>
          fetchDoctorUnavailableDateKeys(doctor.id, availabilityBranchId, calendarDateKeys).catch((): string[] => [])
        ));
        const doctorUnavailableDateKeys = calendarDateKeys.filter(key => candidateDoctors.length > 0
          && unavailableDatesByDoctor.every(dates => dates.includes(key)));
        if (alive) setCalendarAvailability({
          key: queryKey,
          status: 'ready',
          availableDateKeys: availabilityByDate.filter((key): key is string => key !== null),
          doctorUnavailableDateKeys,
          branchClosedDates: [...closureByDate.values()],
          schedule: loadedSchedule
        });
      } catch {
        if (alive) setCalendarAvailability({ key: queryKey, status: 'error', availableDateKeys: [], schedule });
      }
    };
    void loadCalendarAvailability();
    return () => { alive = false; };
  }, [availabilityBranchId, availabilityServiceId, availabilityDuration, calendarAvailability, calendarQueryKey, doctorId, doctors, viewMonth]);

  useEffect(() => {
    if (!availabilityBranchId || !availabilityServiceId || availabilityDuration < 1) return;
    const queryKey = availabilityQueryKey;
    if (availability?.key === queryKey && (availability.status === 'ready' || availability.status === 'error')) return;
    if (doctors.length === 0) return;
    let alive = true;
    fetchDoctorSlots(availabilityBranchId, dateKey, availabilityDuration, doctors)
      .then(list => {
        if (!alive) return;
        setAvailability({ key: queryKey, status: 'ready', slots: list });
        setSelectedSlot(current => {
          if (!current) return current;
          const stillAvailable = list.find(slot => slot.label === current && slot.state === 'available');
          return stillAvailable && (!doctorIdRef.current || stillAvailable.doctorIds.includes(doctorIdRef.current)) ? current : '';
        });
      })
      .catch(() => { if (alive) setAvailability({ key: queryKey, status: 'error', slots: [] }); });
    return () => { alive = false; };
  }, [availability, availabilityBranchId, availabilityServiceId, availabilityDuration, availabilityQueryKey, availabilityRetry, dateKey, doctors]);

  useEffect(() => {
    fetchMyAppointments().then(list => setPendingAppointments(list.filter(item => item.status === 'Requested'))).catch(() => undefined);
  }, []);

  const visibleServices = useMemo(() => services.filter(item => `${item.name} ${item.description}`.toLowerCase().includes(serviceQuery.toLowerCase())), [services, serviceQuery]);
  const activeDoctors = doctorId ? doctors.filter(item => item.id === doctorId) : doctors;
  const currentAvailability = availability?.key === availabilityQueryKey ? availability : null;
  const slots = currentAvailability?.slots ?? [];
  const availabilityLoading = Boolean(branch && service && doctors.length > 0
    && (!currentAvailability || currentAvailability.status === 'loading'));
  const availableSlots = slots.filter(item => item.state === 'available' && item.doctorIds.some(id => activeDoctors.some(doctor => doctor.id === id)));
  const currentCalendar = calendarAvailability?.key === calendarQueryKey ? calendarAvailability : null;
  const calendarLoading = Boolean(branch && service && !currentCalendar);
  const bookableDateSet = new Set(currentCalendar?.availableDateKeys ?? []);
  const isDateAvailable = (key: string) => bookingDateError(key) === null
    && currentCalendar?.status === 'ready'
    && bookableDateSet.has(key);
  const dateAvailabilityLabel = (key: string) => {
    if (bookingDateError(key)) return 'Outside the booking window';
    if (calendarLoading) return 'Checking availability';
    if (currentCalendar?.status === 'error') return 'Availability could not be checked';
    const schedule = currentCalendar?.schedule;
    if (schedule && !schedule.hoursConfigured) return 'Branch schedule not configured';
    if (schedule && !isOperatingDay(key, schedule.operatingDays)) return 'Clinic is closed';
    if (schedule?.closedDates.some(item => item.dateKey === key)) return 'Clinic is closed on this date';
    const selectedDoctor = doctorId ? doctors.find(doctor => doctor.id === doctorId) : null;
    if (selectedDoctor && schedule?.hoursConfigured && !hourlySlotLabels(schedule, availabilityDuration)
      .some(start => doctorCanCoverReservation(selectedDoctor, availabilityBranchId, key, start, availabilityDuration))) return 'Doctor is not scheduled';
    return isDateAvailable(key) ? 'Available' : 'No appointment times are available';
  };
  const dateExplanations = (key: string) => {
    const explanations: { title: string; message: string }[] = [];
    const closure = currentCalendar?.branchClosedDates?.find(item => item.dateKey === key)
      ?? currentCalendar?.schedule?.closedDates.find(item => item.dateKey === key);
    if (closure) explanations.push({
      title: 'Branch closed date',
      message: closure.reason.trim() || 'The clinic is closed on this date.'
    });
    if (currentCalendar?.doctorUnavailableDateKeys?.includes(key)) explanations.push({
      title: 'Doctor unavailable date',
      message: 'The selected doctor is unavailable on this date.'
    });
    return explanations;
  };
  const currentSchedule = currentCalendar?.schedule;
  const selectedDoctor = doctorId ? doctors.find(doctor => doctor.id === doctorId) : null;
  const sampleDateForWeekday = (weekday: ClinicWeekday) => Array.from({ length: 7 }, (_, index) => offsetDateKey(earliestDateKey, index))
    .find(key => weekdayForDateKey(key) === weekday);
  const branchClosedWeekdays = currentSchedule?.hoursConfigured
    ? weekdayEntries.filter(day => !currentSchedule.operatingDays.includes(day.key))
    : null;
  const branchWeeklyStarts = currentSchedule?.hoursConfigured ? hourlySlotLabels(currentSchedule, availabilityDuration) : [];
  const doctorCanWorkWeekday = (doctor: Doctor, weekday: ClinicWeekday) => {
    const window = doctor.availabilityWindows[weekday];
    if (!window) return false;
    if (currentSchedule?.hoursConfigured && currentSchedule.operatingDays.includes(weekday)) {
      const sampleDate = sampleDateForWeekday(weekday);
      return Boolean(sampleDate && branchWeeklyStarts.some(start =>
        doctorCanCoverReservation(doctor, availabilityBranchId, sampleDate, start, availabilityDuration)));
    }
    return hourlyBookingStartLabels(window.start, window.end, availabilityDuration).length > 0;
  };
  const doctorScheduleConfigured = doctorId
    ? Boolean(selectedDoctor && doctorHasConfiguredAvailability(selectedDoctor))
    : doctors.some(doctorHasConfiguredAvailability);
  const doctorUnavailableWeekdays = doctorId
    ? selectedDoctor && doctorScheduleConfigured
      ? weekdayEntries.filter(day => !doctorCanWorkWeekday(selectedDoctor, day.key))
      : null
    : currentSchedule?.hoursConfigured && doctorScheduleConfigured
      ? weekdayEntries.filter(day => {
        const sampleDate = sampleDateForWeekday(day.key);
        return !sampleDate || !currentSchedule.operatingDays.includes(day.key)
          || !doctors.some(doctor => branchWeeklyStarts.some(start =>
            doctorCanCoverReservation(doctor, availabilityBranchId, sampleDate, start, availabilityDuration)));
      })
      : null;
  const rescheduleReasonRequired = rescheduleAppointmentStatus === 'Upcoming';
  const canContinue = step === 1 ? Boolean(service) : step === 2 ? Boolean(branch) : step === 3 ? true : step === 4 ? Boolean(selectedSlot && availableSlots.some(slot => slot.label === selectedSlot)) : Boolean(details.fullName.trim() && details.email.trim() && /^\d{10,11}$/.test(details.phone) && (!rescheduleReasonRequired || changeReason.trim()));

  const resetAvailabilitySelection = () => {
    setDoctors([]); doctorIdRef.current = null; setDoctorId(null); setSelectedSlot('');
    const tomorrowKey = offsetDateKey(manilaDateKey(), 1);
    setDateKey(tomorrowKey); setViewMonth(tomorrowKey.slice(0, 7));
  };
  const chooseService = (item: ClinicService) => {
    resetAvailabilitySelection(); setService(item); setStep(branchFirst ? 3 : 2); setError('');
  };
  const chooseBranch = (item: Branch) => {
    resetAvailabilitySelection(); setBranch(item); setStep(3); setError('');
  };
  const chooseDoctor = (id: string | null) => {
    doctorIdRef.current = id; setDoctorId(id); setSelectedSlot('');
    if (rescheduleFlow) setError('');
  };
  const moveStep = (next: Step) => { setError(''); setStep(next); };
  const updateCalendar = (offset: number) => { const date = new Date(`${viewMonth}-01T12:00:00`); date.setMonth(date.getMonth() + offset); setViewMonth(monthKey(date)); };
  const pickDate = (key: string) => {
    if (!isDateAvailable(key)) return;
    if (key !== dateKey) setSelectedSlot('');
    setDateKey(key);
  };
  const goBack = () => {
    if (branchFirst && step === 1) { navigate('/branches'); return; }
    if (branchFirst && step === 3) { moveStep(1); return; }
    moveStep((step - 1) as Step);
  };

  const displayStep = branchFirst && step === 1 ? 2 : step;
  const flowStepLabels = branchFirst ? ['Branch', 'Service', 'Doctor', 'Date & Time', 'Review'] : ['Service', 'Branch', 'Doctor', 'Date & Time', 'Review'];
  const activeFlowStep = branchFirst && step === 1 ? 1 : step - 1;

  const submit = async () => {
    if (submitting || !service || !branch || !selectedSlot) return;
    setSubmitting(true); setError('');
    try {
      let result: Appointment | null = null;
      let changeId = '';
      if (requestReference) {
        changeId = await requestAppointmentChange(requestReference, {
          kind: 'reschedule', reason: rescheduleReasonRequired ? changeReason.trim() : '', dateKey,
          slot: selectedSlot, preferredDoctorId: doctorId
        });
        setReference(requestReference);
        setSuccess(true);
      } else {
        result = await createPatientBooking({
          branchId: branch.id, serviceId: service.id, preferredDoctorId: doctorId,
          dateKey, slot: selectedSlot, fullName: details.fullName, email: details.email,
          phone: details.phone, reason: details.reason, rescheduleReference: directReschedule,
          rescheduleReason: directReschedule ? (rescheduleReasonRequired ? changeReason.trim() : '') : undefined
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
    <span className="patient-eyebrow">{directReschedule ? 'APPOINTMENT UPDATED' : requestReference ? 'Request sent' : 'Booking confirmed'}</span>
    <h1>{directReschedule ? 'Your appointment has been rescheduled' : requestReference ? 'Your reschedule request was sent' : 'Your appointment request was sent'}</h1>
    <p>{directReschedule ? 'Your updated date and time have been saved. The clinic will review your appointment request, and you can track its status from your dashboard.' : requestReference ? 'The clinic will review your preferred change. Your current appointment remains in place until a decision is made.' : 'The clinic will review your appointment request. You can track the status from your dashboard.'}</p>
    <div className="patient-confirm-summary"><b>Reference #{reference}</b><span>{service?.name} · {branch?.name}</span><span>{formatDay(dateKey, 'long')} at {selectedSlot}</span>{assignedDoctorName && <span>Assigned doctor: {assignedDoctorName}</span>}</div>
    <div className="patient-action-row"><button className="patient-button secondary" onClick={() => navigate(`/appointment/${reference}`)}>View details</button><button className="patient-button" onClick={() => navigate('/dashboard')}>Back to dashboard</button></div>
  </section></main>;

  return <main className="patient-booking-page">
    <header className="patient-booking-top"><button className="patient-back-link" onClick={goBack}><ArrowLeft size={16} /> Back</button><strong>MediCare <span>Appointment Booking</span></strong><span className="patient-step-count">Step {displayStep} of 5</span></header>
    <section className="patient-booking-card">
      <div className="patient-progress"><span style={{ width: `${progress[displayStep - 1]}%` }} /></div>
      <div className="patient-step-labels">{flowStepLabels.map((label, index) => <span key={label} className={index === activeFlowStep ? 'current' : index < activeFlowStep ? 'done' : ''}>{index + 1}. {label}</span>)}</div>
      {error && <p className="patient-alert" role="alert">{error}</p>}
      {rescheduleLoading && <section className="patient-step-body"><p className="patient-state">Loading your appointment details and availability…</p></section>}

      {!rescheduleLoading && step === 1 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step {displayStep} · Find the right care</span><h1>Select a service</h1><p>{branchFirst && branch ? `Choose a service available at ${branch.name}. Appointment length is shown for each service.` : 'Choose the service for your visit. Appointment length is shown for each service.'}</p></div>
        <label className="patient-search"><Search size={18} /><input value={serviceQuery} onChange={event => setServiceQuery(event.target.value)} placeholder="Search services" /></label>
        {loading ? <p className="patient-state">Loading available services…</p> : visibleServices.length ? <div className="patient-service-grid">{visibleServices.map(item => <button key={item.id} className={`patient-service-card ${service?.id === item.id ? 'selected' : ''}`} onClick={() => chooseService(item)}>
          <span className="patient-service-icon"><Stethoscope size={21} /></span><span className="patient-card-title">{item.name}</span><span className="patient-card-copy">{item.description || 'Care from our clinic team.'}</span><span className="patient-card-meta"><Clock3 size={15} /> {item.durationMinutes} minutes</span><span className="patient-card-arrow"><ArrowRight size={17} /></span>
        </button>)}</div> : <p className="patient-state">No active services are available to book right now.</p>}
        {pendingAppointments.length >= 2 && <p className="patient-note">You have two requests waiting for approval. You can book again after the clinic reviews one.</p>}
      </section>}

      {!rescheduleLoading && step === 2 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 2 · Choose a location</span><h1>Select a branch</h1><p>{service ? `Showing branches that offer ${service.name}.` : 'Choose a service first.'}</p></div>
        {!service ? <p className="patient-state">Choose a service first.</p> : loading ? <p className="patient-state">Checking branch availability…</p> : branchOptions.length ? <div className="patient-branch-grid patient-booking-branch-list">{branchOptions.map(item => <article key={item.id} className={`patient-directory-card patient-booking-branch ${branch?.id === item.id ? 'selected' : ''}`}><div className="patient-booking-branch-info"><h2>{item.name}</h2>{item.address && <p><MapPin size={16} aria-hidden="true"/><span>{item.address}</span></p>}{(item.phone || item.hours) && <div className="patient-booking-branch-meta">{item.phone && <span><Phone size={15} aria-hidden="true"/>{item.phone}</span>}{item.hours && <span><Clock3 size={15} aria-hidden="true"/>{item.hours}</span>}</div>}</div><button type="button" className="patient-button" aria-pressed={branch?.id === item.id} onClick={() => chooseBranch(item)}>Select Branch</button></article>)}</div> : error ? <p className="patient-state">Branch eligibility could not be verified. See the message above.</p> : <p className="patient-state">This service is not currently bookable at any branch with configured hours and eligible doctors.</p>}
      </section>}

      {!rescheduleLoading && step === 3 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 3 · Your care team</span><h1>Choose a doctor</h1><p>Select a qualified doctor or let MediCare assign an available doctor for this service.</p></div>
        {branch && <div className="patient-context-chip"><MapPin size={15} /> {branch.name} <span>·</span> {service?.name}</div>}
        <div className="patient-doctor-grid"><button className={`patient-doctor-card preference ${doctorId === null ? 'selected' : ''}`} onClick={() => chooseDoctor(null)}><span className="patient-doctor-avatar"><Stethoscope size={20} /></span><strong>No Preference</strong><span>Assign the first qualified doctor available for your selected time.</span><i>{doctorId === null && <Check size={15} />}</i></button>
          {doctors.map(item => <button key={item.id} className={`patient-doctor-card ${doctorId === item.id ? 'selected' : ''}`} onClick={() => chooseDoctor(item.id)}><span className="patient-doctor-avatar"><Stethoscope size={20} /></span><strong>{item.name}</strong><span>{item.specialty}</span><small>Availability is checked for your full appointment duration.</small><i>{doctorId === item.id && <Check size={15} />}</i></button>)}</div>
        {!loading && !doctors.length && <p className="patient-state">No qualified doctors with configured availability are currently listed for this branch.</p>}
        <div className="patient-step-actions"><button className="patient-button secondary" onClick={() => moveStep(branchFirst ? 1 : 2)}>Back</button><button className="patient-button" disabled={!doctors.length || loading} onClick={() => moveStep(4)}>Continue <ArrowRight size={16} /></button></div>
      </section>}

      {!rescheduleLoading && step === 4 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 4 · Find a time</span><h1>Select a date and time</h1><p>{doctorId ? 'Select a date when both the clinic and your selected doctor are available.' : 'Select a date when the clinic and a qualified doctor are available.'}</p></div>
        {rescheduleFlow && <div className="patient-context-chip" aria-label="Appointment being rescheduled">Rescheduling · {service?.name} · {branch?.name} · {doctorId ? doctors.find(item => item.id === doctorId)?.name ?? 'Selected doctor' : 'No Preference'}</div>}
        {branch && <div className="patient-context-chip"><MapPin size={15} /> {branch.name} <span>·</span> {service?.durationMinutes} min</div>}
        <div className="patient-availability-summary" aria-label="Schedule summary">
          <section className="patient-availability-summary-group">
            <h2>Branch schedule</h2>
            {!currentSchedule && calendarLoading && <p>Checking schedule...</p>}
            {!currentSchedule && currentCalendar?.status === 'error' && <p>We couldn't load the branch schedule.</p>}
            {currentSchedule && !currentSchedule.hoursConfigured && <p>Schedule not configured.</p>}
            {branchClosedWeekdays?.length === 0 && <p>Open on all configured operating days.</p>}
            {!!branchClosedWeekdays?.length && <div className="patient-unavailable-weekdays">{branchClosedWeekdays.map(day => <span key={day.key}>{day.label} · Closed</span>)}</div>}
          </section>
          <section className="patient-availability-summary-group">
            <h2>Doctor availability</h2>
            {calendarLoading && !currentSchedule && <p>Checking schedule...</p>}
            {!doctorId && currentSchedule && !currentSchedule.hoursConfigured && <p>Schedule not configured.</p>}
            {!doctorId && !currentSchedule && currentCalendar?.status === 'error' && <p>We couldn't check doctor availability.</p>}
            {doctorId && !selectedDoctor && <p>Schedule not configured.</p>}
            {selectedDoctor && !doctorScheduleConfigured && <p>Schedule not configured.</p>}
            {!doctorId && !doctorScheduleConfigured && currentCalendar?.status !== 'error' && <p>Schedule not configured.</p>}
            {!doctorId && doctorScheduleConfigured && (!currentSchedule || !currentSchedule.hoursConfigured) && currentCalendar?.status !== 'error' && <p>Schedule not configured.</p>}
            {doctorUnavailableWeekdays?.length === 0 && <p>Available on all configured days.</p>}
            {!!doctorUnavailableWeekdays?.length && <div className="patient-unavailable-weekdays">{doctorUnavailableWeekdays.map(day => <span key={day.key}>{day.label} · Unavailable</span>)}</div>}
          </section>
        </div>
        <div className="patient-date-time-layout"><div className="patient-calendar">
          <h2>Choose an appointment date</h2>
          <div className="patient-calendar-head"><button type="button" aria-label="Previous month" disabled={earliestDateKey.slice(0, 7) >= viewMonth} onClick={() => updateCalendar(-1)}><ChevronLeft /></button><strong>{new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(`${viewMonth}-01T12:00:00`))}</strong><button type="button" aria-label="Next month" disabled={latestDateKey.slice(0, 7) <= viewMonth} onClick={() => updateCalendar(1)}><ChevronRight /></button></div>
          <div className="patient-calendar-grid weekdays">{['Su','Mo','Tu','We','Th','Fr','Sa'].map(day => <span key={day}>{day}</span>)}</div>
          <div className="patient-calendar-grid">{monthCells(viewMonth).map((key, index) => {
            if (!key) return <span key={`empty-${index}`} />;
            const explanations = bookingDateError(key) ? [] : dateExplanations(key);
            const hasExplanation = explanations.length > 0 && !isDateAvailable(key);
            const explanationText = explanations.map(item => `${item.title}. ${item.message}`).join(' ');
            const unavailable = !isDateAvailable(key);
            return <button key={key} type="button"
              disabled={bookingDateError(key) !== null || (unavailable && !hasExplanation)}
              aria-disabled={unavailable || undefined}
              aria-label={`${formatDay(key, 'long')}: ${hasExplanation ? explanationText : dateAvailabilityLabel(key)}`}
              title={hasExplanation ? explanationText : dateAvailabilityLabel(key)}
              aria-pressed={dateKey === key && !unavailable}
              className={`${unavailable ? 'unavailable' : (dateKey === key ? 'selected' : 'available')}${openDateTooltipKey === key ? ' explanation-open' : ''}`}
              onClick={() => {
                if (unavailable) {
                  if (hasExplanation) setOpenDateTooltipKey(current => current === key ? '' : key);
                  return;
                }
                setOpenDateTooltipKey('');
                pickDate(key);
              }}>
              {Number(key.slice(-2))}
              {hasExplanation && <span className="patient-date-tooltip" aria-hidden="true"><strong>{explanations.map(item => item.title).join(' · ')}</strong>{explanations.map(item => <span key={item.title}>{item.message}</span>)}</span>}
            </button>;
          })}</div>
          <p className="patient-calendar-note"><CalendarDays size={14} /> Dates available from tomorrow through 60 days ahead.</p>
          <p className="patient-date-legend"><span aria-hidden="true" /> Unavailable dates are muted and cannot be selected.</p>
          {calendarLoading && <p className="patient-calendar-status" role="status">Checking available dates...</p>}
          {currentCalendar?.status === 'error' && <div className="patient-availability-error" role="alert"><p>We couldn't check date availability. Please try again.</p><button type="button" className="patient-button secondary" onClick={() => { setCalendarAvailability(null); setCalendarRetry(value => value + 1); }}>Try again</button></div>}
          {currentCalendar?.status === 'ready' && currentCalendar.availableDateKeys.length === 0 && <p className="patient-calendar-status">No dates are available in this month. Choose another month or contact the clinic.</p>}
        </div><div className="patient-times">
          <h2>Available appointment times</h2><p>{formatDay(dateKey, 'long')}</p>
          {availabilityLoading ? <p className="patient-state" role="status">Checking available times...</p>
            : currentAvailability?.status === 'error' ? <div className="patient-availability-error" role="alert"><p>We couldn't load available times. Please try again.</p><button type="button" className="patient-button secondary" onClick={() => { setAvailability({ key: availabilityQueryKey, status: 'loading', slots: [] }); setAvailabilityRetry(value => value + 1); }}>Try again</button></div>
            : availableSlots.length ? <div className="patient-time-grid">{slots.map(slot => {
            const available = slot.state === 'available' && slot.doctorIds.some(id => activeDoctors.some(doctor => doctor.id === id));
            return <button key={slot.label} type="button" disabled={!available || availabilityLoading} aria-pressed={selectedSlot === slot.label && available} className={selectedSlot === slot.label && available ? 'selected' : ''} onClick={() => setSelectedSlot(slot.label)}>{slot.label}</button>;
          })}</div> : <p className="patient-state">No available appointment times for this date. Please choose another date.</p>}
          {selectedSlot && availableSlots.some(slot => slot.label === selectedSlot) && <p className="patient-selected-slot" role="status">Selected appointment: {formatDay(dateKey, 'long')} at {selectedSlot}</p>}
          <span className="patient-doctor-note">{doctorId ? `Availability for ${doctors.find(item => item.id === doctorId)?.name}` : 'A qualified doctor will be assigned when you confirm.'}</span>
        </div></div>
        <div className="patient-step-actions"><button className="patient-button secondary" onClick={() => moveStep(3)}>Back</button><button className="patient-button" disabled={!canContinue || availabilityLoading || loading} onClick={() => moveStep(5)}>Continue <ArrowRight size={16} /></button></div>
      </section>}

      {!rescheduleLoading && step === 5 && <section className="patient-step-body">
        <div className="patient-section-title"><span className="patient-eyebrow">Step 5 · Review your visit</span><h1>Patient details &amp; review</h1><p>Review your details and appointment before submitting your request.</p></div>
        <div className="patient-review-layout"><form className="patient-details-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <label>Full name<input required maxLength={100} value={details.fullName} onChange={event => setDetails(current => ({ ...current, fullName: event.target.value }))} /></label>
          <label>Email address<input required type="email" readOnly value={details.email} /></label>
          <label>Contact number<input required inputMode="numeric" pattern="[0-9]{10,11}" maxLength={11} value={details.phone} onChange={event => setDetails(current => ({ ...current, phone: event.target.value.replace(/\D/g, '') }))} /></label>
          <label>Additional notes (optional)<small className="patient-form-description">Is there anything you'd like the clinic to know before your appointment?</small><textarea maxLength={500} value={details.reason} onChange={event => setDetails(current => ({ ...current, reason: event.target.value }))} placeholder="Enter any additional information here..." /></label>
          {rescheduleFlow && rescheduleReasonRequired && <label className="patient-reschedule-reason">Reason for rescheduling<textarea required maxLength={500} value={changeReason} onChange={event => setChangeReason(event.target.value)} placeholder="Please tell the clinic why you need to change this appointment" /></label>}
          <div className="patient-step-actions patient-review-actions"><button type="button" className="patient-button secondary" onClick={() => moveStep(4)}>Back</button><button type="submit" className={`patient-button ${!requestReference && !directReschedule ? 'patient-submit-booking' : ''}`} disabled={!canContinue || submitting}>{submitting ? 'Saving…' : requestReference ? 'Send request' : directReschedule ? 'Confirm reschedule' : 'Submit Booking Request'} <Check size={16} /></button></div>
        </form><aside className="patient-review-card"><span className="patient-eyebrow">Booking Summary</span><h2>{service?.name}</h2><div><Clock3 size={16} /><span>{service?.durationMinutes} minutes</span></div><div><MapPin size={16} /><span>{branch?.name}{branch?.address && <small>{branch.address}</small>}</span></div><div><CalendarDays size={16} /><span>{formatDay(dateKey, 'long')}<small>{selectedSlot}</small></span></div><div><Stethoscope size={16} /><span>{doctorId ? doctors.find(item => item.id === doctorId)?.name : 'No Preference'}<small>{doctorId ? doctors.find(item => item.id === doctorId)?.specialty : 'A qualified doctor will be assigned when your booking is processed.'}</small></span></div><p>Your booking request will be sent to the clinic for review. Your appointment is not confirmed until the clinic approves it.</p></aside></div>
      </section>}
    </section>
    {step !== 5 && <footer className="patient-booking-foot">MediCare Clinic · Your health, our priority</footer>}
  </main>;
}
