import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock3, MapPin, Phone, Search } from 'lucide-react';
import { useBranches } from './BranchProvide';
import { fetchSchedule } from './ScheduleStore';
import { fetchActiveServicesForBooking, fetchServiceAssignmentForBooking } from './ServiceStore';
import { doctorHasConfiguredAvailability, fetchDoctorsForBranch } from './doctorstorage';
import './PatientPortalFigma.css';

type Bookability = 'checking' | 'bookable' | 'unavailable';

export function PatientBranches() {
  const { branches } = useBranches();
  const [search, setSearch] = useState('');
  const [bookability, setBookability] = useState<{ branchIds: string; values: Record<string, Bookability> }>({ branchIds: '', values: {} });
  const navigate = useNavigate();
  const branchIds = JSON.stringify(branches.map(branch => branch.id));

  useEffect(() => {
    let current = true;
    const checking = Object.fromEntries(branches.map(branch => [branch.id, 'checking' as const]));

    const checkBranches = async () => {
      let services;
      try {
        services = await fetchActiveServicesForBooking();
      } catch {
        if (current) setBookability({
          branchIds,
          values: Object.fromEntries(branches.map(branch => [branch.id, 'unavailable' as const]))
        });
        return;
      }

      await Promise.all(branches.map(async branch => {
        let isBookable = false;
        try {
          const [schedule, doctors] = await Promise.all([
            fetchSchedule(branch.id),
            fetchDoctorsForBranch(branch.id)
          ]);
          const hasBookableDoctor = doctors.some(doctor => doctor.active
            && doctor.branchId === branch.id
            && doctorHasConfiguredAvailability(doctor));

          if (schedule.hoursConfigured && hasBookableDoctor) {
            const assignments = await Promise.all(services.map(service =>
              fetchServiceAssignmentForBooking(service.id, branch.id).catch(() => null)
            ));
            isBookable = assignments.some(assignment => assignment?.enabled === true);
          }
        } catch {
          // Missing, unconfigured, or unreadable branch setup means booking is
          // unavailable here; it should not prevent patients viewing locations.
        }

        if (current) setBookability(previous => ({
          branchIds,
          values: {
            ...(previous.branchIds === branchIds ? previous.values : checking),
            [branch.id]: isBookable ? 'bookable' : 'unavailable'
          }
        }));
      }));
    };

    void checkBranches();
    return () => { current = false; };
  }, [branches, branchIds]);

  const filtered = branches.filter(branch => `${branch.name} ${branch.address}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <main className="patient-portal-page">
    <div className="patient-page-heading"><h1>Choose a Clinic Branch</h1><p>Browse our clinic locations and choose where you'd like to book your appointment.</p></div>
    <label className="patient-page-search"><Search size={17}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search branches"/></label>
    <div className="patient-branch-directory">{filtered.map(branch => {
      const status = bookability.branchIds === branchIds ? bookability.values[branch.id] ?? 'checking' : 'checking';
      const bookable = status === 'bookable';
      return <article className="patient-branch-directory-card" key={branch.id}>
      <div className="patient-branch-directory-info"><h2>{branch.name}</h2>{branch.address && <p><MapPin size={16} aria-hidden="true"/><span>{branch.address}</span></p>}
        {(branch.phone || branch.hours) && <div className="patient-branch-directory-meta">{branch.phone && <span><Phone size={15} aria-hidden="true"/>{branch.phone}</span>}{branch.hours && <span><Clock3 size={15} aria-hidden="true"/>{branch.hours}</span>}</div>}
        {!bookable && status === 'unavailable' && <small className="patient-branch-booking-unavailable">Online booking is not yet available for this branch.</small>}
      </div>
      <button type="button" className="patient-button" disabled={!bookable} onClick={() => navigate('/book',{state:{branch}})}>
        {status === 'checking' ? 'Checking availability…' : bookable ? 'Select Branch' : 'Not yet bookable'}
      </button>
    </article>;
    })}</div>
    {!filtered.length && <p className="patient-state">No branches match your search.</p>}
  </main>;
}
