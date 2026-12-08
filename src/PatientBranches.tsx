import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock3, MapPin, Phone, Search } from 'lucide-react';
import { useBranches } from './BranchProvide';
import './PatientPortalFigma.css';

export function PatientBranches() {
  const { branches } = useBranches();
  const [search, setSearch] = useState('');
  const navigate = useNavigate();
  const filtered = branches.filter(branch => `${branch.name} ${branch.address}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <main className="patient-portal-page">
    <div className="patient-page-heading"><h1>Choose a Clinic Branch</h1><p>Browse our clinic locations and choose where you'd like to book your appointment.</p></div>
    <label className="patient-page-search"><Search size={17}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search branches"/></label>
    <div className="patient-branch-directory">{filtered.map(branch => <article className="patient-branch-directory-card" key={branch.id}>
      <div className="patient-branch-directory-info"><h2>{branch.name}</h2>{branch.address && <p><MapPin size={16} aria-hidden="true"/><span>{branch.address}</span></p>}
        {(branch.phone || branch.hours) && <div className="patient-branch-directory-meta">{branch.phone && <span><Phone size={15} aria-hidden="true"/>{branch.phone}</span>}{branch.hours && <span><Clock3 size={15} aria-hidden="true"/>{branch.hours}</span>}</div>}
      </div>
      <button type="button" className="patient-button" onClick={() => navigate('/book',{state:{branch}})}>Select Branch</button>
    </article>)}</div>
    {!filtered.length && <p className="patient-state">No branches match your search.</p>}
  </main>;
}
