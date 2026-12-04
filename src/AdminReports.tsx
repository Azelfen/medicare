import { useEffect, useMemo, useState } from 'react';
import { Building2, CalendarDays, CalendarRange, ChartNoAxesCombined, CircleHelp, RotateCw } from 'lucide-react';
import { fetchAdminAppointmentReportRecords } from './AppointmentsStore';
import type { AppointmentReportRecord, AppointmentStatus } from './AppointmentsStore';
import { fetchBranchRecords } from './BranchProvide';
import type { BranchRecord } from './BranchProvide';
import {
  appointmentTrend,
  countByBranch,
  countByStatus,
  defaultReportRange,
  filterReportAppointments,
  REPORT_STATUSES
} from './AdminReportsStore';
import './AdminReports.css';

function Metric({ label, value, detail, tone = '' }: { label: string; value: number; detail: string; tone?: string }) {
  return <article className="admin-metric-card">
    <h3>{label}</h3>
    <p className={`admin-metric-value ${tone}`}>{value.toLocaleString()}</p>
    <span>{detail}</span>
  </article>;
}

function EmptyChart({ children }: { children: string }) {
  return <div className="admin-report-empty"><CalendarDays size={23} /><strong>No matching appointments</strong><span>{children}</span></div>;
}

export function AdminReports() {
  const initialRange = useMemo(() => defaultReportRange(), []);
  const [filters, setFilters] = useState({ ...initialRange, branchId: '', status: 'all' as AppointmentStatus | 'all' });
  const [records, setRecords] = useState<AppointmentReportRecord[] | null>(null);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const invalidRange = Boolean(filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo);

  useEffect(() => {
    let current = true;
    if (invalidRange) {
      setLoading(false);
      setError('The start date must be on or before the end date.');
      return () => { current = false; };
    }

    setLoading(true);
    setError('');
    Promise.all([
      fetchAdminAppointmentReportRecords(filters.dateFrom, filters.dateTo),
      fetchBranchRecords()
    ]).then(([nextRecords, nextBranches]) => {
      if (!current) return;
      setRecords(nextRecords);
      setBranches(nextBranches);
      setLoading(false);
    }).catch(() => {
      if (!current) return;
      setError('Reports could not be loaded. Check the Firebase connection and deployed admin read permissions.');
      setRecords(null);
      setLoading(false);
    });

    return () => { current = false; };
  }, [filters.dateFrom, filters.dateTo, invalidRange, refreshKey]);

  const filtered = useMemo(() => records ? filterReportAppointments(records, filters) : [], [records, filters]);
  const statusCounts = useMemo(() => countByStatus(filtered), [filtered]);
  const branchCounts = useMemo(() => countByBranch(filtered, branches), [filtered, branches]);
  const trend = useMemo(() => appointmentTrend(filtered, filters.dateFrom, filters.dateTo), [filtered, filters.dateFrom, filters.dateTo]);
  const maxBranchCount = Math.max(1, ...branchCounts.map(item => item.count));
  const maxTrendCount = Math.max(1, ...trend.map(item => item.count));

  const updateFilter = <Key extends keyof typeof filters>(key: Key, value: typeof filters[Key]) => {
    setFilters(current => ({ ...current, [key]: value }));
  };

  const resetFilters = () => setFilters({ ...defaultReportRange(), branchId: '', status: 'all' });

  return <section className="admin-reports">
    <div className="admin-report-heading">
      <div><p className="admin-report-eyebrow">ADMIN ANALYTICS</p><h1>Reports</h1>
        <p>Appointment activity across branches, based on recorded booking dates and statuses.</p></div>
      <button type="button" className="admin-report-refresh" onClick={() => setRefreshKey(value => value + 1)} disabled={loading}>
        <RotateCw size={14} /> Refresh data
      </button>
    </div>

    <section className="admin-report-panel admin-report-filters" aria-label="Report filters">
      <div className="admin-report-panel-heading"><div><h2>Report filters</h2><p>Dates are interpreted in Asia/Manila.</p></div><CalendarRange size={17} /></div>
      <div className="admin-report-filter-grid">
        <label><span>From date</span><input type="date" value={filters.dateFrom} max={filters.dateTo || undefined} onChange={event => updateFilter('dateFrom', event.target.value)} /></label>
        <label><span>To date</span><input type="date" value={filters.dateTo} min={filters.dateFrom || undefined} onChange={event => updateFilter('dateTo', event.target.value)} /></label>
        <label><span>Branch</span><select value={filters.branchId} onChange={event => updateFilter('branchId', event.target.value)}>
          <option value="">All branches</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.active ? '' : ' (inactive)'}</option>)}
        </select></label>
        <label><span>Status</span><select value={filters.status} onChange={event => updateFilter('status', event.target.value as AppointmentStatus | 'all')}>
          <option value="all">All statuses</option>{REPORT_STATUSES.map(status => <option key={status} value={status}>{status}</option>)}
        </select></label>
        <button type="button" className="admin-report-reset" onClick={resetFilters}>Reset filters</button>
      </div>
      {invalidRange && <p className="admin-report-range-error" role="alert">The start date must be on or before the end date.</p>}
    </section>

    {loading ? <div className="admin-report-state"><span className="admin-spinner" />Loading appointment reports…</div>
      : error ? <div className="admin-report-state admin-report-state-error"><strong>Report data is unavailable</strong><span>{error}</span>
          <button type="button" className="admin-report-refresh" onClick={() => setRefreshKey(value => value + 1)}><RotateCw size={14} /> Try again</button></div>
        : <>
          <section className="admin-metrics-grid admin-report-metrics" aria-label="Appointment totals">
            <Metric label="Total appointments" value={filtered.length} detail="Matching selected filters" />
            <Metric label="Requested" value={statusCounts.find(item => item.id === 'Requested')?.count ?? 0} detail="Awaiting clinic review" tone="admin-report-value-requested" />
            <Metric label="Upcoming" value={statusCounts.find(item => item.id === 'Upcoming')?.count ?? 0} detail="Scheduled appointments" tone="admin-report-value-upcoming" />
            <Metric label="Completed" value={statusCounts.find(item => item.id === 'Completed')?.count ?? 0} detail="Marked as completed" tone="admin-report-value-completed" />
          </section>

          <section className="admin-report-panel admin-report-status-panel" aria-labelledby="report-status-title">
            <div className="admin-report-panel-heading"><div><h2 id="report-status-title">Appointments by Status</h2><p>Counts after applying the current date, branch, and status filters.</p></div><ChartNoAxesCombined size={17} /></div>
            {filtered.length === 0 ? <EmptyChart>Adjust the filters or date range to see appointment totals.</EmptyChart>
              : <div className="admin-report-status-list">{statusCounts.map(item => <div className="admin-report-status-row" key={item.id}>
                <div><span className={`admin-report-status-dot is-${item.id.toLowerCase()}`} />{item.label}<strong>{item.count.toLocaleString()}</strong></div>
                <div className="admin-report-bar-track"><span className={`is-${item.id.toLowerCase()}`} style={{ width: `${(item.count / filtered.length) * 100}%` }} /></div>
              </div>)}</div>}
          </section>

          <div className="admin-report-charts">
            <section className="admin-report-panel" aria-labelledby="report-branch-title">
              <div className="admin-report-panel-heading"><div><h2 id="report-branch-title">Appointment Distribution by Branch</h2><p>Branch recorded on each appointment.</p></div><Building2 size={17} /></div>
              {filtered.length === 0 ? <EmptyChart>Branch distribution will appear when appointments match your filters.</EmptyChart>
                : <div className="admin-report-branch-list">{branchCounts.filter(item => item.count > 0).map(item => <div className="admin-report-branch-row" key={item.id}>
                  <div><span>{item.label}</span><strong>{item.count.toLocaleString()}</strong></div>
                  <div className="admin-report-bar-track"><span style={{ width: `${Math.max(2, (item.count / maxBranchCount) * 100)}%` }} /></div>
                </div>)}</div>}
            </section>

            <section className="admin-report-panel admin-report-trend-panel" aria-labelledby="report-trend-title">
              <div className="admin-report-panel-heading"><div><h2 id="report-trend-title">Appointment Trends</h2><p>Daily totals for up to 90 days; monthly totals for wider ranges.</p></div><CalendarDays size={17} /></div>
              {filtered.length === 0 || trend.length === 0 ? <EmptyChart>Trend data will appear when appointments match your filters.</EmptyChart>
                : <div className="admin-report-trend" role="img" aria-label={`Appointment trend with ${filtered.length} matching appointments`}>
                    <div className="admin-report-trend-bars">{trend.map(point => <div className="admin-report-trend-column" key={point.key} title={`${point.label}: ${point.count}`}>
                      <span className="admin-report-trend-count">{point.count || ''}</span><div className="admin-report-trend-track"><i style={{ height: `${Math.max(point.count > 0 ? 6 : 0, (point.count / maxTrendCount) * 100)}%` }} /></div>
                      <small>{point.label}</small>
                    </div>)}</div>
                  </div>}
            </section>
          </div>

          <p className="admin-report-limitation"><CircleHelp size={14} />Service and doctor reports are unavailable because appointment records do not currently store service or doctor references.</p>
        </>}
  </section>;
}
