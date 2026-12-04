import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { FirebaseError } from 'firebase/app';
import { Clock3, Save } from 'lucide-react';
import { fetchBranchRecords } from './BranchProvide';
import type { BranchRecord } from './BranchProvide';
import { isOperatingDay, isReservationWithinOperatingHours, isValidOperatingWindow, manilaDateKey, parseAppointmentStart } from './ManilaTime';
import type { ClinicWeekday } from './ManilaTime';
import { fetchBookedSlots, fetchReservedIntervals, fetchSchedule, saveScheduleHours, slotKeyOf, slotLabels } from './ScheduleStore';
import type { Schedule } from './ScheduleStore';
import './AdminScheduleManagement.css';

const WEEKDAYS: { value: ClinicWeekday; label: string }[] = [
  { value: 'monday', label: 'Monday' },
  { value: 'tuesday', label: 'Tuesday' },
  { value: 'wednesday', label: 'Wednesday' },
  { value: 'thursday', label: 'Thursday' },
  { value: 'friday', label: 'Friday' },
  { value: 'saturday', label: 'Saturday' },
  { value: 'sunday', label: 'Sunday' }
];

interface HoursForm { open: string; close: string; operatingDays: ClinicWeekday[] }

function defaultHours(schedule?: Schedule): HoursForm {
  return { open: schedule?.open ?? '', close: schedule?.close ?? '', operatingDays: [...(schedule?.operatingDays ?? [])] };
}

function errorMessage(error: unknown, operation: 'load' | 'save') {
  if (error instanceof FirebaseError) {
    if (error.code === 'permission-denied') return 'This change is not permitted. Ask an administrator to check schedule access.';
    if (error.code === 'unavailable' || error.code === 'network-request-failed') return 'The service is unavailable. Check the connection and try again.';
  }
  return operation === 'load' ? 'Could not load branch schedules. Try again.' : 'Could not save the regular schedule. Check the values and try again.';
}

function reservationStart(slotKey: string) {
  if (!/^\d{4}$/.test(slotKey)) return null;
  return parseAppointmentStart(`${slotKey.slice(0, 2)}:${slotKey.slice(2)}`);
}

export function AdminScheduleManagement() {
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [schedules, setSchedules] = useState<Record<string, Schedule>>({});
  const [branchId, setBranchId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [hours, setHours] = useState<HoursForm>(() => defaultHours());
  const branchIdRef = useRef('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const nextBranches = await fetchBranchRecords();
      const pairs = await Promise.all(nextBranches.map(async branch => [branch.id, await fetchSchedule(branch.id)] as const));
      const nextSchedules = Object.fromEntries(pairs);
      const nextBranchId = nextBranches.some(branch => branch.id === branchIdRef.current)
        ? branchIdRef.current
        : nextBranches[0]?.id ?? '';
      setBranches(nextBranches);
      setSchedules(nextSchedules);
      branchIdRef.current = nextBranchId;
      setBranchId(nextBranchId);
      setHours(defaultHours(nextSchedules[nextBranchId]));
      setLoadError('');
      return true;
    } catch (failure) {
      setLoadError(errorMessage(failure, 'load'));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  // This effect starts the initial Firestore load; its async completion owns loading/data state.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void loadData(); }, [loadData]);

  const selectedBranch = branches.find(branch => branch.id === branchId) ?? null;
  const selectedSchedule = schedules[branchId] ?? null;

  const selectBranch = (nextId: string) => {
    branchIdRef.current = nextId;
    setBranchId(nextId);
    setHours(defaultHours(schedules[nextId]));
    setNotice('');
    setError('');
  };

  const toggleDay = (day: ClinicWeekday) => {
    setHours(current => ({
      ...current,
      operatingDays: current.operatingDays.includes(day)
        ? current.operatingDays.filter(item => item !== day)
        : [...current.operatingDays, day]
    }));
  };

  const saveHours = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedBranch || !selectedSchedule) return;
    setNotice('');
    setError('');
    if (!isValidOperatingWindow(hours.open, hours.close)) {
      setError('Closing time must be later than opening time. Enter valid 24-hour times.');
      return;
    }
    if (hours.operatingDays.length === 0) {
      setError('Select at least one operating day.');
      return;
    }

    setSaving(true);
    try {
      const [legacyBookings, ledgerReservations] = await Promise.all([
        fetchBookedSlots(branchId),
        fetchReservedIntervals(branchId)
      ]);
      const today = manilaDateKey();
      const allowedLegacySlots = new Set(slotLabels({ ...selectedSchedule, ...hours }).map(slotKeyOf));
      const displacedLegacy = legacyBookings.filter(slot => slot.dateKey >= today
        && (!isOperatingDay(slot.dateKey, hours.operatingDays) || !allowedLegacySlots.has(slot.slotKey)));
      const displacedLedger = ledgerReservations.filter(item => {
        if (item.dateKey < today) return false;
        const start = reservationStart(item.slotKey);
        return !isOperatingDay(item.dateKey, hours.operatingDays)
          || !start
          || !isReservationWithinOperatingHours(start, 60, hours.open, hours.close);
      });
      const displacedCount = displacedLegacy.length + displacedLedger.length;
      if (displacedCount > 0) {
        setError(`This change would make ${displacedCount} future booked interval${displacedCount === 1 ? '' : 's'} unavailable. Keep the current schedule or coordinate those appointments first.`);
        return;
      }

      await saveScheduleHours(branchId, hours);
      const nextSchedule: Schedule = { ...selectedSchedule, ...hours, hoursConfigured: true };
      setSchedules(current => ({ ...current, [branchId]: nextSchedule }));
      setNotice(`The regular schedule for ${selectedBranch.name} was saved. Existing booking and temporary-exception data were preserved.`);
    } catch (failure) {
      setError(errorMessage(failure, 'save'));
    } finally {
      setSaving(false);
    }
  };

  const scheduleConfigured = (schedule?: Schedule) => Boolean(schedule?.hoursConfigured && schedule.operatingDays.length > 0);
  const daysSummary = (schedule?: Schedule) => {
    if (!scheduleConfigured(schedule)) return 'Not configured';
    return WEEKDAYS.filter(day => schedule?.operatingDays.includes(day.value)).map(day => day.label.slice(0, 3)).join(', ');
  };

  return <div className="admin-schedules">
    <div className="admin-schedules-heading">
      <div><h1>Branch Schedule Management</h1><p>Set each branch’s regular opening hours and operating days. Temporary closures and blocked times are managed by Staff.</p></div>
    </div>

    {notice && <p className="admin-schedules-notice" role="status">{notice}</p>}
    {error && <p className="admin-schedules-error" role="alert">{error}</p>}

    {loadError ? <div className="admin-schedules-state admin-schedules-load-error" role="alert"><p>{loadError}</p><button className="admin-schedules-secondary" type="button" onClick={() => void loadData()}>Retry</button></div>
      : loading ? <div className="admin-schedules-state"><span className="admin-schedules-spinner" /> Loading branch schedules…</div>
        : branches.length === 0 ? <div className="admin-schedules-state">No branches are available to schedule.</div>
          : <>
            <section className="admin-schedules-panel admin-schedules-branch-picker">
              <label>Select branch<select value={branchId} onChange={event => selectBranch(event.target.value)}>
                {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.active ? '' : ' (Inactive)'}</option>)}
              </select></label>
              <div className="admin-schedules-branch-hint"><span className={`admin-schedules-status ${selectedBranch?.active ? 'is-active' : 'is-inactive'}`}>{selectedBranch?.active ? 'Active branch' : 'Inactive branch'}</span><span>Regular hours apply on the selected operating days.</span></div>
            </section>

            <section className="admin-schedules-panel" aria-labelledby="schedule-directory-title">
              <div className="admin-schedules-panel-heading"><div><h2 id="schedule-directory-title">Branch schedules</h2><p>Branches without saved hours and operating days are unavailable for booking.</p></div><span className="admin-schedules-result-count">{branches.length} branches</span></div>
              <div className="admin-schedules-table-wrap"><table className="admin-schedules-table">
                <thead><tr><th scope="col">Branch</th><th scope="col">Opening Hours</th><th scope="col">Operating Days</th><th scope="col">Branch Status</th><th scope="col">Schedule Setup</th><th scope="col">Action</th></tr></thead>
                <tbody>{branches.map(branch => {
                  const schedule = schedules[branch.id];
                  const configured = scheduleConfigured(schedule);
                  return <tr key={branch.id} className={branchId === branch.id ? 'is-selected' : ''}>
                    <td><strong>{branch.name}</strong></td>
                    <td>{configured ? `${schedule?.open} – ${schedule?.close}` : 'Not configured'}</td>
                    <td>{daysSummary(schedule)}</td>
                    <td><span className={`admin-schedules-status ${branch.active ? 'is-active' : 'is-inactive'}`}>{branch.active ? 'Active' : 'Inactive'}</span></td>
                    <td><span className={`admin-schedules-status ${configured ? 'is-active' : 'is-inactive'}`}>{configured ? 'Configured' : 'Unconfigured'}</span></td>
                    <td><button type="button" className="admin-schedules-row-action" onClick={() => selectBranch(branch.id)} aria-label={`Edit ${branch.name} schedule`}>{branchId === branch.id ? 'Selected' : 'Edit'}</button></td>
                  </tr>;
                })}</tbody>
              </table></div>
            </section>

            {selectedBranch && selectedSchedule && <section className="admin-schedules-panel" aria-labelledby="regular-schedule-title">
              <div className="admin-schedules-panel-heading"><div><h2 id="regular-schedule-title">Regular schedule · {selectedBranch.name}</h2><p>{scheduleConfigured(selectedSchedule) ? 'Saved opening hours and operating days determine when this branch can accept bookings.' : 'Unconfigured: this branch has no bookable days until valid hours and at least one day are saved.'}</p></div><Clock3 size={18} aria-hidden="true" /></div>
              <form className="admin-schedules-form admin-schedules-hours-form" onSubmit={event => void saveHours(event)}>
                <label>Opening time<input type="time" required value={hours.open} onChange={event => setHours(current => ({ ...current, open: event.target.value }))} /></label>
                <label>Closing time<input type="time" required value={hours.close} onChange={event => setHours(current => ({ ...current, close: event.target.value }))} /></label>
                <fieldset className="admin-schedules-days-field"><legend>Operating days</legend><div className="admin-schedules-days-grid">
                  {WEEKDAYS.map(day => <label key={day.value} className={hours.operatingDays.includes(day.value) ? 'is-selected' : ''}><input type="checkbox" checked={hours.operatingDays.includes(day.value)} onChange={() => toggleDay(day.value)} /><span>{day.label}</span></label>)}
                </div></fieldset>
                <button className="admin-schedules-primary" type="submit" disabled={saving}><Save size={15} />{saving ? 'Saving…' : 'Save regular schedule'}</button>
              </form>
            </section>}
          </>}
  </div>;
}
