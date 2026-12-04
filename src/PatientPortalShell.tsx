import { createContext, useCallback, useContext, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';

interface HeaderContent { pathname: string; title: string; subtitle: string }
type HeaderUpdater = (header: HeaderContent | null) => void;
const PatientPortalHeaderContext = createContext<HeaderUpdater>(() => undefined);

export function usePatientPortalHeader() {
  return useContext(PatientPortalHeaderContext);
}

const defaultHeaders: Record<string, Omit<HeaderContent, 'pathname'>> = {
  '/dashboard': { title: 'My Appointments', subtitle: 'Manage your bookings and appointment history' },
  '/book': { title: 'Book an Appointment', subtitle: 'Step 1 of 5 • Select a service' },
  '/patient/branches': { title: 'Clinic Branches', subtitle: 'Find a MediCare clinic near you' },
  '/profile': { title: 'My Profile', subtitle: 'Manage your personal information' }
};

export function PatientPortalShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [headerOverride, setHeaderOverride] = useState<HeaderContent | null>(null);
  const setHeader = useCallback<HeaderUpdater>(header => setHeaderOverride(header), []);
  const defaultHeader = location.pathname.startsWith('/appointment/')
    ? { title: 'Appointment Details', subtitle: 'View appointment information and request changes' }
    : defaultHeaders[location.pathname] ?? { title: 'Patient Portal', subtitle: '' };
  const header = headerOverride?.pathname === location.pathname ? headerOverride : { ...defaultHeader, pathname: location.pathname };
  const signOut = async () => { await logout(); navigate('/login', { replace: true }); };
  return <PatientPortalHeaderContext.Provider value={setHeader}><div className="patient-portal-shell">
    <aside className="patient-shell-sidebar">
      <Link className="patient-shell-brand" to="/dashboard"><span>✚</span>MediCare Clinic</Link>
      <small className="patient-shell-label">PATIENT PORTAL</small>
      <nav aria-label="Patient portal">
        <NavLink to="/dashboard" end className={({ isActive }) => isActive || location.pathname.startsWith('/appointment/') ? 'active' : undefined}>My Appointments</NavLink>
        <NavLink to="/book" end>Book Appointment</NavLink>
        <NavLink to="/patient/branches" end>Clinic Branches</NavLink>
        <NavLink to="/profile" end>My Profile</NavLink>
      </nav>
      <div className="patient-shell-account"><span>Signed in as {user?.name || 'Patient'}</span><button type="button" onClick={() => void signOut()}>Log out</button></div>
    </aside>
    <div className="patient-shell-content">
      <header className="patient-shell-header"><div><strong>{header.title}</strong><span>{header.subtitle}</span></div><div className="patient-shell-utilities">Help • Notifications • Profile</div></header>
      <Outlet />
    </div>
  </div></PatientPortalHeaderContext.Provider>;
}
