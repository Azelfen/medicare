import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import {
  activityActionLabel,
  activityDateKey,
  fetchActivityLogsPage,
  formatActivityTime
} from './ActivityLogsStore';
import type { ActivityLogRecord, ActivityLogsCursor } from './ActivityLogsStore';
import './AdminActivityLogs.css';

const PAGE_SIZE = 50;

export function AdminActivityLogs() {
  const [records, setRecords] = useState<ActivityLogRecord[]>([]);
  const [cursor, setCursor] = useState<ActivityLogsCursor | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'staff'>('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const loadFirstPage = useCallback(async () => {
    try {
      const page = await fetchActivityLogsPage(PAGE_SIZE);
      setRecords(page.records);
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    } catch {
      setError('Could not load activity records. Refresh and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let current = true;
    fetchActivityLogsPage(PAGE_SIZE).then(page => {
      if (!current) return;
      setRecords(page.records);
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    }).catch(() => {
      if (current) setError('Could not load activity records. Refresh and try again.');
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, []);

  const branches = useMemo(() => [...new Map(records
    .filter(record => record.branchId && record.branchName)
    .map(record => [record.branchId as string, record.branchName as string])).entries()]
    .map(([id, name]) => ({ id, name })), [records]);
  const targetTypes = useMemo(() => [...new Set(records.map(record => record.targetType))].sort(), [records]);
  const filteredRecords = useMemo(() => {
    const term = search.trim().toLowerCase();
    return records.filter(record => {
      const matchesSearch = !term || [record.actorName, record.action, record.targetName, record.targetId, record.branchName ?? '']
        .some(value => value.toLowerCase().includes(term));
      const matchesBranch = branchFilter === 'all' || record.branchId === branchFilter;
      const matchesRole = roleFilter === 'all' || record.actorRole === roleFilter;
      const matchesType = typeFilter === 'all' || record.targetType === typeFilter;
      const key = activityDateKey(record.createdAt);
      return matchesSearch && matchesBranch && matchesRole && matchesType
        && (!dateFrom || key >= dateFrom) && (!dateTo || key <= dateTo);
    });
  }, [branchFilter, dateFrom, dateTo, records, roleFilter, search, typeFilter]);

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setError('');
    try {
      const page = await fetchActivityLogsPage(PAGE_SIZE, cursor);
      setRecords(current => [...current, ...page.records]);
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    } catch {
      setError('Could not load more activity records. Try again.');
    } finally {
      setLoadingMore(false);
    }
  };

  return <div className="admin-activity-page">
    <div className="admin-page-heading">
      <div><h1>Activity Logs</h1><p>Review recorded administrative and branch activity across the clinic.</p></div>
      <button type="button" className="admin-activity-refresh" onClick={() => { setLoading(true); setError(''); void loadFirstPage(); }} disabled={loading}>
        <RefreshCw size={15} aria-hidden="true" /> {loading ? 'Refreshing…' : 'Refresh'}
      </button>
    </div>

    <section className="admin-activity-panel" aria-labelledby="activity-log-list-title">
      <div className="admin-activity-panel-heading">
        <div><h2 id="activity-log-list-title">Recorded activity</h2><p>Activity entries are read-only and visible to administrators across all branches.</p></div>
        <span>{loading ? 'Loading…' : `${filteredRecords.length} shown · ${records.length} loaded`}</span>
      </div>
      <div className="admin-activity-filters">
        <label className="admin-activity-search"><span>Search</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Person, action, branch, or record" /></label>
        <label><span>Branch</span><select value={branchFilter} onChange={event => setBranchFilter(event.target.value)}><option value="all">All branches</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
        <label><span>Performed by</span><select value={roleFilter} onChange={event => setRoleFilter(event.target.value as 'all' | 'admin' | 'staff')}><option value="all">All roles</option><option value="admin">Admin</option><option value="staff">Staff</option></select></label>
        <label><span>Area</span><select value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="all">All areas</option>{targetTypes.map(type => <option key={type} value={type}>{activityActionLabel(type)}</option>)}</select></label>
        <label><span>From date</span><input type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} /></label>
        <label><span>To date</span><input type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} /></label>
      </div>
      {dateFrom && dateTo && dateFrom > dateTo && <p className="admin-activity-filter-error" role="alert">The start date is after the end date.</p>}
      {error && <p className="admin-activity-error" role="alert">{error}</p>}
      {loading ? <div className="admin-activity-empty"><span className="admin-spinner" /> Loading activity records…</div>
        : error && records.length === 0 ? <div className="admin-activity-empty"><Activity size={22} /><strong>Activity records are unavailable</strong><span>Check the connection and try again.</span></div>
        : filteredRecords.length === 0 ? <div className="admin-activity-empty"><Activity size={22} /><strong>{records.length ? 'No matching activity' : 'No activity records yet'}</strong><span>{records.length ? 'Adjust your search or filters.' : 'There are no recorded activity entries to display.'}</span></div>
        : <div className="admin-activity-table-wrap"><table className="admin-activity-table">
          <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">Record</th><th scope="col">Branch</th></tr></thead>
          <tbody>{filteredRecords.map(record => <tr key={record.id}>
            <td>{formatActivityTime(record.createdAt)}</td>
            <td><strong>{record.actorName}</strong><span>{record.actorRole === 'admin' ? 'Admin' : 'Staff'}</span></td>
            <td>{activityActionLabel(record.action)}</td>
            <td><strong>{record.targetName}</strong><span>{activityActionLabel(record.targetType)} · {record.targetId}</span></td>
            <td>{record.branchName || 'System-wide'}</td>
          </tr>)}</tbody>
        </table></div>}
      {!loading && hasMore && <div className="admin-activity-load-more"><button type="button" className="admin-activity-refresh" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more'}</button></div>}
    </section>
  </div>;
}
