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
    <div className="patient-page-heading"><h1>Our Clinic Branches</h1><p>Choose a location for your appointment.</p></div>
    <label className="patient-page-search"><Search size={17}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search branches"/></label>
    <div className="patient-branch-directory">{filtered.map(branch => <article className="patient-directory-card" key={branch.id}><h2>{branch.name}</h2><p><MapPin size={16}/>{branch.address}</p><p><Phone size={16}/>{branch.phone}</p><p><Clock3 size={16}/>{branch.hours || 'Hours unavailable'}</p><button className="patient-button" onClick={() => navigate('/book',{state:{branch}})}>Book at This Branch</button></article>)}</div>
    {!filtered.length && <p className="patient-state">No branches match your search.</p>}
  </main>;
}
