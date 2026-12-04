import {useEffect} from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { BranchProvider } from './BranchProvide';
import { AuthProvider, useAuth } from './AuthContext';
import { RequireAdmin, RequireAuth, RequireStaff } from './RequireAuth';
import { Appointment } from './Appointment';
import { Branches } from './Branches';
import { Booking } from './Booking';
import { Login } from './Login';
import { Register } from './Register';
import { Dashboard } from './Dashboard';
import { AppointmentDetails } from './AppointmentDetails';
import { AdminPortal } from './AdminPortal';
import { StaffPortal } from './StaffPortal';
import { PatientBranches } from './PatientBranches';
import { PatientProfile } from './PatientProfile';
import { PatientPortalShell } from './PatientPortalShell';

const openedOnHome = window.location.pathname === '/';
let redirected = false;

function HomeRoute() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const loggingOut = (location.state as { logout?: boolean } | null)?.logout === true;

  useEffect(() => {
    if (loggingOut) logout();
    redirected = true;
  }, [loggingOut]);

  if (loggingOut) return <Appointment />;
  if (user && openedOnHome && !redirected) {
    if (user.role === 'admin') return <Navigate to="/admin" replace />;
    if (user.role === 'staff') return <Navigate to={user.active && user.branchId ? '/staff' : '/staff/login'} replace />;
    if (user.role === 'patient') return <Navigate to="/dashboard" replace />;
  }
  return <Appointment />;
}

function RegistrationRoute() {
  const { user } = useAuth();
  if (user?.role === 'staff') return <Navigate to={user.active ? '/staff' : '/staff/login'} replace />;
  return <Register />;
}

export default function App() {
  return (
    <AuthProvider>
      <BranchProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HomeRoute />} />
            <Route path="/branches" element={<Branches />} />
            <Route path="/login" element={<Login />} />
            <Route path="/admin/login" element={<Login />} />
            <Route path="/staff/login" element={<Login />} />
            <Route path="/register" element={<RegistrationRoute />} />
            <Route element={<RequireAuth><PatientPortalShell /></RequireAuth>}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/patient/branches" element={<PatientBranches />} />
              <Route path="/profile" element={<PatientProfile />} />
              <Route path="/appointment/:reference" element={<AppointmentDetails />} />
              <Route path="/book" element={<Booking />} />
            </Route>
            <Route path="/admin" element={<RequireAdmin><AdminPortal /></RequireAdmin>} />
            <Route path="/staff/*" element={<RequireStaff><StaffPortal /></RequireStaff>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </BranchProvider>
    </AuthProvider>
  );
}
