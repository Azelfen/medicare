import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Building2,
  CalendarClock,
  CalendarDays,
  ChartNoAxesCombined,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Plus,
  Stethoscope,
  UsersRound
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { AdminDashboard } from './AdminDashboard';
import { AdminBranchManagement } from './AdminBranchManagement';
import { AdminDoctorManagement } from './AdminDoctorManagement';
import { AdminScheduleManagement } from './AdminScheduleManagement';
import { AdminAppointmentManagement } from './AdminAppointmentManagement';
import { AdminServiceManagement } from './AdminServiceManagement';
import { AdminReports } from './AdminReports';
import { AdminStaffManagement } from './AdminStaffManagement';
import { AdminActivityLogs } from './AdminActivityLogs';
import { PortalLogoutDialog } from './PortalLogoutDialog';
import './AdminPortal.css';

const sections = [
  { label: 'Dashboard', icon: LayoutDashboard },
  { label: 'Branches', icon: Building2 },
  { label: 'Staff Management', icon: UsersRound },
  { label: 'Doctor Management', icon: Stethoscope },
  { label: 'Services', icon: ClipboardList },
  { label: 'Appointments', icon: CalendarDays },
  { label: 'Schedules', icon: CalendarClock },
  { label: 'Reports', icon: ChartNoAxesCombined },
  { label: 'Activity Logs', icon: Activity }
];

const sectionSubtitle: Record<string, string> = {
  Dashboard: 'System-wide overview across all clinic branches',
  Branches: 'Manage clinic locations and their details',
  'Staff Management': 'Manage staff profiles and branch assignments',
  'Doctor Management': 'Manage doctors and their clinic availability',
  Services: 'Manage clinic services and branch availability',
  Appointments: 'View appointments across all clinic branches',
  Schedules: 'Manage branch operating hours and closures',
  Reports: 'Review appointment activity and trends',
  'Activity Logs': 'Review recent system activity across branches'
};

export function AdminPortal() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState('Dashboard');
  const [logoutOpen, setLogoutOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate('/admin/login', { replace: true });
  };

  return <div className="admin-shell">
    <aside className="admin-sidebar" aria-label="Admin navigation">
      <a className="admin-brand" href="/" aria-label="MediCare Clinic home">
        <span className="admin-brand-mark" aria-hidden="true"><Plus size={19} strokeWidth={3} /></span>
        <span>MediCare Clinic</span>
      </a>
      <p className="admin-portal-label">ADMIN PORTAL</p>

      <nav className="admin-nav">
        {sections.map(({ label, icon: Icon }) => <button
          type="button"
          key={label}
          className={activeSection === label ? 'active' : ''}
          aria-current={activeSection === label ? 'page' : undefined}
          onClick={() => {
            setActiveSection(label);
          }}
        ><Icon size={16} strokeWidth={1.8} /><span>{label}</span></button>)}
      </nav>

      <div className="admin-sidebar-account">
        <span className="admin-avatar" aria-hidden="true">{(user?.name || 'A').charAt(0).toUpperCase()}</span>
        <div className="admin-sidebar-identity">
          <strong>{user?.name || 'Administrator'}</strong>
          <span>{user?.email || 'Admin account'}</span>
        </div>
        <button type="button" className="admin-logout" onClick={() => setLogoutOpen(true)} aria-label="Log out" title="Log out">
          <LogOut size={15} />
        </button>
      </div>
      <div className="admin-sidebar-signed">Signed in</div>
    </aside>

    <div className="admin-main">
      <header className="admin-topbar">
        <div className="admin-topbar-page-title">
          <strong>{activeSection === 'Dashboard' ? 'System Dashboard' : activeSection}</strong>
          <span>{sectionSubtitle[activeSection] ?? 'MediCare Clinic administration'}</span>
        </div>
      </header>

      <main className="admin-content">
        {activeSection === 'Dashboard' ? <AdminDashboard />
          : activeSection === 'Branches' ? <AdminBranchManagement />
          : activeSection === 'Staff Management' ? <AdminStaffManagement />
          : activeSection === 'Doctor Management' ? <AdminDoctorManagement />
          : activeSection === 'Schedules' ? <AdminScheduleManagement />
          : activeSection === 'Appointments' ? <AdminAppointmentManagement />
          : activeSection === 'Services' ? <AdminServiceManagement />
          : activeSection === 'Reports' ? <AdminReports />
          : activeSection === 'Activity Logs' ? <AdminActivityLogs />
          : <AdminDashboard />}
      </main>
    </div>
    <PortalLogoutDialog open={logoutOpen} onClose={() => setLogoutOpen(false)} onConfirm={handleLogout} />
  </div>;
}
