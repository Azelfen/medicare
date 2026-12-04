import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  ChartNoAxesCombined,
  CircleHelp,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Plus,
  Stethoscope,
  UserRound,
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
import './AdminPortal.css';

const sections = [
  { label: 'Dashboard', icon: LayoutDashboard },
  { label: 'Branches', icon: Building2 },
  { label: 'Staff Management', icon: UsersRound },
  { label: 'Doctor Management', icon: Stethoscope },
  { label: 'Services', icon: ClipboardList },
  { label: 'Appointments', icon: CalendarDays },
  { label: 'Schedules', icon: CalendarClock },
  { label: 'Patients', icon: UserRound },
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
  Patients: 'Review registered patient information',
  Reports: 'Review appointment activity and trends',
  'Activity Logs': 'Review recent system activity across branches'
};

export function AdminPortal() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState('Dashboard');
  const [openPanel, setOpenPanel] = useState<'help' | 'notifications' | 'profile' | null>(null);

  const handleLogout = () => {
    logout();
    navigate('/admin/login', { replace: true });
  };

  const togglePanel = (panel: 'help' | 'notifications' | 'profile') => {
    setOpenPanel(current => current === panel ? null : panel);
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
            setOpenPanel(null);
          }}
        ><Icon size={16} strokeWidth={1.8} /><span>{label}</span></button>)}
      </nav>

      <div className="admin-sidebar-account">
        <span className="admin-avatar" aria-hidden="true">{(user?.name || 'A').charAt(0).toUpperCase()}</span>
        <div className="admin-sidebar-identity">
          <strong>{user?.name || 'Administrator'}</strong>
          <span>{user?.email || 'Admin account'}</span>
        </div>
        <button type="button" className="admin-logout" onClick={handleLogout} aria-label="Log out">
          <LogOut size={15} />
        </button>
      </div>
      <div className="admin-sidebar-signed">Signed in <span aria-hidden="true">•</span> <button type="button" onClick={handleLogout}>Log out</button></div>
    </aside>

    <div className="admin-main">
      <header className="admin-topbar">
        <div className="admin-topbar-brand">
          <span className="admin-topbar-mark" aria-hidden="true"><Plus size={17} strokeWidth={3} /></span>
          <span>MediCare Clinic</span>
        </div>
        <div className="admin-topbar-page-title">
          <strong>{activeSection === 'Dashboard' ? 'System Dashboard' : activeSection}</strong>
          <span>{sectionSubtitle[activeSection] ?? 'MediCare Clinic administration'}</span>
        </div>
        <div className="admin-topbar-actions">
          <div className="admin-action-wrap">
            <button type="button" className="admin-topbar-action" aria-expanded={openPanel === 'help'} onClick={() => togglePanel('help')}>
              <CircleHelp size={15} /><span>Help</span>
            </button>
            {openPanel === 'help' && <div className="admin-popover admin-help-popover">
              <strong>Need help?</strong>
              <a href="mailto:medicare.mdc@yahoo.com">medicare.mdc@yahoo.com</a>
              <span>Support hotline: 0998-214-6731</span>
            </div>}
          </div>
          <span className="admin-topbar-separator" aria-hidden="true">•</span>
          <div className="admin-action-wrap">
            <button type="button" className="admin-topbar-action" aria-expanded={openPanel === 'notifications'} onClick={() => togglePanel('notifications')}>
              <Bell size={15} /><span>Notifications</span>
            </button>
            {openPanel === 'notifications' && <div className="admin-popover"><strong>Notifications</strong><span>Notification events are not connected yet.</span></div>}
          </div>
          <span className="admin-topbar-separator" aria-hidden="true">•</span>
          <div className="admin-action-wrap">
            <button type="button" className="admin-topbar-action" aria-expanded={openPanel === 'profile'} onClick={() => togglePanel('profile')}>
              <span className="admin-topbar-avatar" aria-hidden="true">{(user?.name || 'A').charAt(0).toUpperCase()}</span>
              <span>Profile</span>
            </button>
            {openPanel === 'profile' && <div className="admin-popover admin-profile-popover">
              <strong>{user?.name || 'Administrator'}</strong>
              <span>{user?.email}</span>
              <span className="admin-role-chip">Administrator</span>
            </div>}
          </div>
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
          : <section className="admin-module-pending" aria-live="polite">
              <p className="admin-eyebrow">ADMIN PORTAL</p>
              <h1>{activeSection}</h1>
              <p>This module is scheduled for a later implementation stage. The System Dashboard is available now.</p>
              <button type="button" className="admin-primary-button" onClick={() => setActiveSection('Dashboard')}>Return to Dashboard</button>
            </section>}
      </main>
    </div>
  </div>;
}
