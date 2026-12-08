import { createContext, useCallback, useContext, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Building2, CalendarDays, CalendarPlus, LogOut, Plus, UserRound } from 'lucide-react';
import { useAuth } from './AuthContext';
import { PortalLogoutDialog } from './PortalLogoutDialog';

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
  const [logoutOpen, setLogoutOpen] = useState(false);
  const setHeader = useCallback<HeaderUpdater>(header => setHeaderOverride(header), []);
  const defaultHeader = location.pathname.startsWith('/appointment/')
    ? { title: 'Appointment Details', subtitle: 'View appointment information and request changes' }
    : defaultHeaders[location.pathname] ?? { title: 'User Portal', subtitle: '' };
  const header = headerOverride?.pathname === location.pathname ? headerOverride : { ...defaultHeader, pathname: location.pathname };
  const signOut = async () => { await logout(); navigate('/login', { replace: true }); };
  const displayName = user?.name || 'Patient';
  const accountInitial = displayName.trim().charAt(0).toUpperCase() || 'P';
  return <PatientPortalHeaderContext.Provider value={setHeader}><div className="patient-portal-shell">
    <aside className="patient-shell-sidebar">
      <Link className="patient-shell-brand" to="/dashboard" aria-label="MediCare Clinic home"><span className="patient-brand-mark" aria-hidden="true"><Plus size={17} strokeWidth={3} /></span><span className="patient-brand-name">MediCare Clinic</span></Link>
      <small className="patient-shell-label">USER PORTAL</small>
      <nav aria-label="User portal">
        <NavLink to="/dashboard" end className={({ isActive }) => isActive || location.pathname.startsWith('/appointment/') ? 'active' : undefined}><CalendarDays size={17} strokeWidth={1.8} /><span>My Appointments</span></NavLink>
        <NavLink to="/book" end><CalendarPlus size={17} strokeWidth={1.8} /><span>Book Appointment</span></NavLink>
        <NavLink to="/patient/branches" end><Building2 size={17} strokeWidth={1.8} /><span>Clinic Branches</span></NavLink>
        <NavLink to="/profile" end><UserRound size={17} strokeWidth={1.8} /><span>My Profile</span></NavLink>
      </nav>
      <div className="patient-shell-account">
        <div className="patient-shell-identity">
          <span className="patient-shell-avatar" aria-hidden="true">{accountInitial}</span>
          <span className="patient-shell-account-copy"><strong>{displayName}</strong><span>{user?.email || 'Signed-in account'}</span></span>
          <button type="button" className="patient-shell-logout-icon" onClick={() => setLogoutOpen(true)} aria-label="Log out" title="Log out"><LogOut size={16} /></button>
        </div>
        <div className="patient-shell-signed-in">Signed in</div>
      </div>
    </aside>
    <div className="patient-shell-content">
      <header className="patient-shell-header">
        <div className="patient-shell-header-title"><strong>{header.title}</strong><span>{header.subtitle}</span></div>
      </header>
      <Outlet />
    </div>
    <PortalLogoutDialog open={logoutOpen} onClose={() => setLogoutOpen(false)} onConfirm={signOut} />
  </div></PatientPortalHeaderContext.Provider>;
}
