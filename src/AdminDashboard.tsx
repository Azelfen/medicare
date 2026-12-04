import { useEffect, useState } from 'react';
import { Activity, Building2, CalendarDays, CircleHelp, Stethoscope } from 'lucide-react';
import { fetchAdminDashboardData, initialAdminDashboardLiveCounts, subscribeAdminDashboardCounts } from './AdminDashboardStore';
import type { AdminDashboardData, AdminDashboardLiveCounts } from './AdminDashboardStore';
import { toDateKey } from './AppointmentsStore';
import { activityActionLabel, fetchRecentActivityLogs, formatActivityTime } from './ActivityLogsStore';
import type { ActivityLogRecord } from './ActivityLogsStore';

function MetricCard({ label, value, detail }: { label: string; value: number | null; detail: string }) {
  return <article className="admin-metric-card">
    <h3>{label}</h3>
    <p className={value === null ? 'admin-metric-value unavailable' : 'admin-metric-value'}>{value === null ? '—' : value.toLocaleString()}</p>
    <span>{detail}</span>
  </article>;
}

export function AdminDashboard() {
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [liveCounts, setLiveCounts] = useState<AdminDashboardLiveCounts>(initialAdminDashboardLiveCounts);
  const [loading, setLoading] = useState(true);
  const [recentActivity, setRecentActivity] = useState<ActivityLogRecord[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState(false);
  const [todayKey] = useState(() => toDateKey(new Date()));

  useEffect(() => {
    let current = true;
    fetchAdminDashboardData(todayKey).then(result => {
      if (current) {
        setData(result);
        setLoading(false);
      }
    });
    return () => { current = false; };
  }, [todayKey]);

  useEffect(() => subscribeAdminDashboardCounts(setLiveCounts), []);

  useEffect(() => {
    let current = true;
    fetchRecentActivityLogs(5).then(records => {
      if (!current) return;
      setRecentActivity(records);
      setActivityError(false);
    }).catch(() => {
      if (current) setActivityError(true);
    }).finally(() => {
      if (current) setActivityLoading(false);
    });
    return () => { current = false; };
  }, []);

  const activeBranches = data?.branches?.filter(branch => branch.active).length ?? null;
  const activeDoctors = data?.doctors?.filter(doctor => doctor.active).length ?? null;
  const activeServices = liveCounts.activeServices.value;
  const enabledServiceAssignments = data?.services?.reduce((total, service) =>
    total + service.branchAssignments.filter(assignment => service.active && assignment.enabled).length, 0) ?? null;
  const unavailableCount = data ? [
    data.branches === null,
    data.doctors === null,
    data.services === null,
    data.appointmentsToday === null,
    data.pendingToday === null,
    data.completedToday === null,
    data.cancelledToday === null,
    data.appointmentsByBranch === null
  ].filter(Boolean).length : 0;
  const liveCountErrors = [liveCounts.activeStaff, liveCounts.registeredPatients, liveCounts.activeServices]
    .filter(metric => metric.status === 'error');
  const patientPermissionDenied = liveCounts.registeredPatients.error === 'permission-denied';

  const branchCounts = data?.appointmentsByBranch;
  const maxBranchCount = Math.max(1, ...(branchCounts?.map(branch => branch.count) ?? []));
  const hasBranchAppointments = (branchCounts ?? []).some(branch => branch.count > 0);
  const [todayLabel] = useState(() => new Date().toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila'
  }));

  return <>
    <div className="admin-page-heading">
      <div>
        <h1>System Overview</h1>
        <p>Monitor appointment activity and clinic operations across branches.</p>
      </div>
      <span className="admin-date-pill"><CalendarDays size={14} /> {todayLabel}</span>
    </div>

    {(unavailableCount > 0 || liveCountErrors.length > 0) && <div className="admin-data-notice" role="status">
      <CircleHelp size={16} />
      <span>{patientPermissionDenied
        ? 'Registered patient count is unavailable: current Firestore Rules do not allow Admin queries for users with role == patient.'
        : 'Some live metrics could not be loaded. Check the Firebase connection and read permissions.'}</span>
    </div>}

    <section className="admin-metrics-grid" aria-label="System statistics">
      <MetricCard label="Total branches" value={data?.branches?.length ?? null} detail={activeBranches === null ? 'Branch data unavailable' : `${activeBranches} active`} />
      <MetricCard label="Active staff" value={liveCounts.activeStaff.value} detail={liveCounts.activeStaff.status === 'loading'
        ? 'Loading eligible Staff profiles…'
        : liveCounts.activeStaff.status === 'error' ? 'Staff count unavailable' : 'Active profile, complete setup, active branch'} />
      <MetricCard label="Registered patients" value={liveCounts.registeredPatients.value} detail={liveCounts.registeredPatients.status === 'loading'
        ? 'Loading patient count…'
        : liveCounts.registeredPatients.status === 'error' ? 'Patient count unavailable' : 'Patient profiles only'} />
      <MetricCard label="Doctors" value={data?.doctors?.length ?? null} detail={activeDoctors === null ? 'Doctor data unavailable' : `${activeDoctors} active`} />
      <MetricCard label="Active services" value={activeServices} detail={liveCounts.activeServices.status === 'loading'
        ? 'Loading active services…'
        : liveCounts.activeServices.status === 'error' ? 'Service count unavailable'
          : enabledServiceAssignments === null ? 'Branch assignment details unavailable' : `${enabledServiceAssignments} enabled branch assignments`} />
      <MetricCard label="Appointments today" value={data?.appointmentsToday ?? null} detail="Across all clinic branches" />
      <MetricCard label="Pending requests" value={data?.pendingToday ?? null} detail="Requested appointments today" />
      <MetricCard label="Completed" value={data?.completedToday ?? null} detail="Appointments today" />
      <MetricCard label="Cancelled" value={data?.cancelledToday ?? null} detail="Appointments today" />
    </section>

    <div className="admin-dashboard-panels">
      <section className="admin-panel admin-branch-panel" aria-labelledby="branch-metrics-title">
        <div className="admin-panel-heading">
          <div>
            <h2 id="branch-metrics-title">Appointments by Branch</h2>
            <p>Today’s appointments across active branches.</p>
          </div>
          <Building2 size={17} aria-hidden="true" />
        </div>
        {loading ? <div className="admin-panel-state"><span className="admin-spinner" /> Loading branch activity…</div>
          : branchCounts == null ? <div className="admin-panel-state">Branch appointment counts are unavailable.</div>
          : !hasBranchAppointments ? <div className="admin-panel-state admin-empty-state">
              <CalendarDays size={23} />
              <strong>No appointments scheduled today</strong>
              <span>Branch totals will appear here when bookings are recorded.</span>
            </div>
          : <div className="admin-branch-list">
              {branchCounts.filter(branch => branch.count > 0).map(branch => <div className="admin-branch-row" key={branch.branchId}>
                <div className="admin-branch-row-label"><span>{branch.branchName}</span><strong>{branch.count}</strong></div>
                <div className="admin-bar-track" role="img" aria-label={`${branch.branchName}: ${branch.count} appointments`}>
                  <span style={{ width: `${Math.max(5, (branch.count / maxBranchCount) * 100)}%` }} />
                </div>
              </div>)}
            </div>}
      </section>

      <section className="admin-panel admin-activity-panel" aria-labelledby="recent-activity-title">
        <div className="admin-panel-heading">
          <div>
            <h2 id="recent-activity-title">Recent System Activity</h2>
            <p>Recent administrative and branch updates.</p>
          </div>
          <Activity size={17} aria-hidden="true" />
        </div>
        {activityLoading ? <div className="admin-panel-state"><span className="admin-spinner" /> Loading recent activity…</div>
          : activityError ? <div className="admin-panel-state" role="alert">Recent activity is unavailable. Check Admin access and refresh the page.</div>
          : recentActivity.length === 0 ? <div className="admin-panel-state admin-empty-state">
              <Stethoscope size={23} />
              <strong>No activity records yet</strong>
              <span>Recorded system actions will appear here when activity recording is enabled.</span>
            </div>
          : <ul className="admin-recent-activity" aria-label="Latest system activity">
              {recentActivity.map(record => <li key={record.id}>
                <span className="admin-recent-activity-icon"><Activity size={14} aria-hidden="true" /></span>
                <div><strong>{record.actorName}</strong><span>{activityActionLabel(record.action)} · {record.targetName}</span><small>{record.branchName || 'System-wide'} · {formatActivityTime(record.createdAt)}</small></div>
              </li>)}
            </ul>}
      </section>
    </div>
  </>;
}
