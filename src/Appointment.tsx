import { Link, useNavigate } from 'react-router-dom';
import './index.css';
import { useState } from 'react';
import { ArrowRight, Clock3, MapPin, Menu, Phone, Plus, X } from 'lucide-react';
import { useBranches } from './BranchProvide';
import { useAuth } from './AuthContext';

const steps = [
  'Select a service and clinic branch',
  'Choose a doctor or No Preference',
  'Select an available date and time',
  'Submit request and await confirmation'
];

export function Appointment() {
const { branches } = useBranches();
const [menuOpen, setMenuOpen] = useState(false);
const navigate = useNavigate();
const { user, logout } = useAuth();

return <main className="MediCare-site">
  <header className="site-header">
    <a className="brand" href="#top" aria-label="MediCare Clinic home">
      <span className="brand-mark" aria-hidden="true"><Plus size={24} strokeWidth={2.8} /></span>
      <span>MediCare Clinic</span>
    </a>
    <nav className={menuOpen ? 'main-nav is-open' : 'main-nav'} aria-label="Primary navigation">
      <a className="active" href="#top" onClick={() => setMenuOpen(false)}>Home</a>
      <Link to="/branches" onClick={() => setMenuOpen(false)}>Our Branches</Link>
    </nav>
    <div className="header-actions">
      <button className="text-action" onClick={user ? logout : () => navigate('/login')}>{user ? 'Log Out' : 'Log In'}</button>
      {!user && <button className="register-action" onClick={() => navigate('/register')}>Register</button>}
      <button className="primary-button header-button" onClick={() => navigate('/dashboard')}>Book an Appointment</button>
    </div>
    <button className="menu-toggle" aria-label={menuOpen ? 'Close menu' : 'Open menu'} onClick={() => setMenuOpen(!menuOpen)}>
      {menuOpen ? <X size={23} /> : <Menu size={23} />}
    </button>
  </header>

  <section className="hero" id="top">
    <div className="hero-copy">
      <span className="eyebrow">MULTI-BRANCH HEALTHCARE</span>
      <h1><span>Modern, Accessible Care</span> <strong>Across All Our Clinic Branches</strong></h1>
      <p>Log in or register to book your clinic visit online.</p>
      <div className="hero-actions">
        <button className="primary-button" onClick={() => navigate('/dashboard')}>Book an Appointment</button>
        <Link className="secondary-button" to="/branches">View Branches</Link>
      </div>
    </div>
    <aside className="booking-guide" aria-labelledby="booking-guide-title">
      <h2 id="booking-guide-title">How Online Booking Works</h2>
      <ol>
        {steps.map((step, index) => <li key={step}><span className="step-number">{index + 1}</span><span>{step}</span></li>)}
      </ol>
    </aside>
  </section>

  <section className="branches-section" id="branches" aria-labelledby="branches-title">
    <div className="section-heading">
      <div>
        <h2 id="branches-title">Our Clinic Branches</h2>
        <p>Choose a convenient location near you for general consultations and routine check-ups.</p>
      </div>
      <Link className="all-branches" to="/branches">See All Branches <ArrowRight size={15} /></Link>
    </div>
    <div className="branch-grid">
      {branches.slice(0, 3).map(branch => <article className="branch-card" key={branch.name}>
          <h3>{branch.name}</h3>
          <ul>
            <li><MapPin size={14} className="detail-icon pin" /><span>{branch.address}</span></li>
            <li><Phone size={14} className="detail-icon" /><span>{branch.phone}</span></li>
            <li><Clock3 size={14} className="detail-icon" /><span>{branch.hours}</span></li>
          </ul>
          <button className="branch-button" onClick={() => navigate('/dashboard')}>Book at This Branch</button>
        </article>)}
    </div>
  </section>

  <footer className="site-footer" id="contact">
    <div>
      <h2>MediCare Multi-Branch Clinic</h2>
      <p>Centralized Patient Appointment &amp; Outpatient Scheduling Network</p>
      <small>© 2026 MediCare Clinic Organization. All rights reserved.</small>
    </div>
    <div className="footer-right">
      <p><a href="#top">Home</a><span> • </span><Link to="/branches">Our Branches</Link><span> • </span><Link to="/admin/login">Staff Portal</Link></p>
      <p>Support Hotline: 0998-214-6731 | medicare.mdc@yahoo.com</p>
    </div>
  </footer>
</main>;
}
