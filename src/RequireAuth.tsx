import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './AuthContext';
import type { Branch } from './BranchesData';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) {
    const branch = (location.state as { branch?: Branch } | null)?.branch;
    return <Navigate to="/login" replace state={{ from: location.pathname, branch }} />;
  }

  if (user.role === 'staff') {
    return <Navigate to={user.active && user.branchId ? '/staff' : '/staff/login'} replace state={{ from: location.pathname }} />;
  }

  if (user.role !== 'patient' && user.role !== 'admin') {
    return <Navigate to="/login" replace state={{ from: location.pathname, notice: 'We could not verify your account role. Please try again or contact the clinic.' }} />;
  }

  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  }

  if (user.role === 'admin') return <>{children}</>;
  if (user.role === 'staff') return <Navigate to={user.active && user.branchId ? '/staff' : '/staff/login'} replace />;
  if (user.role === 'patient') return <Navigate to="/dashboard" replace />;
  return <Navigate to="/admin/login" replace state={{ from: location.pathname, notice: 'We could not verify your account role. Please try again.' }} />;

}

export function RequireStaff({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) return <Navigate to="/staff/login" replace state={{ from: location.pathname }} />;
  if (user.role === 'staff') {
    if (user.active && user.branchId) return <>{children}</>;
    return <Navigate to="/staff/login" replace state={{ from: location.pathname, notice: 'This Staff account is inactive or has an invalid branch assignment.' }} />;
  }
  if (user.role === 'admin') return <Navigate to="/admin" replace />;
  if (user.role === 'patient') return <Navigate to="/dashboard" replace />;
  return <Navigate to="/staff/login" replace state={{ from: location.pathname, notice: 'We could not verify your Staff access. Please contact an administrator.' }} />;
}
