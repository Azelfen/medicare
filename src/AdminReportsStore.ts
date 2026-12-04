import type { AppointmentReportRecord, AppointmentStatus } from './AppointmentsStore';
import type { BranchRecord } from './BranchProvide';

export const REPORT_STATUSES: AppointmentStatus[] = ['Requested', 'Upcoming', 'Completed', 'Cancelled'];

export interface AdminReportFilters {
  dateFrom: string;
  dateTo: string;
  branchId: string;
  status: AppointmentStatus | 'all';
}

export interface ReportCount {
  id: string;
  label: string;
  count: number;
}

export interface ReportTrendPoint {
  key: string;
  label: string;
  count: number;
}

export function manilaDateKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function shiftDateKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function defaultReportRange(today = manilaDateKey()): Pick<AdminReportFilters, 'dateFrom' | 'dateTo'> {
  return { dateFrom: shiftDateKey(today, -29), dateTo: today };
}

export function filterReportAppointments(
  appointments: AppointmentReportRecord[],
  filters: AdminReportFilters
): AppointmentReportRecord[] {
  return appointments.filter(appointment =>
    (!filters.dateFrom || appointment.dateKey >= filters.dateFrom)
    && (!filters.dateTo || appointment.dateKey <= filters.dateTo)
    && (!filters.branchId || appointment.branchId === filters.branchId)
    && (filters.status === 'all' || appointment.status === filters.status)
  );
}

export function countByStatus(appointments: AppointmentReportRecord[]): ReportCount[] {
  return REPORT_STATUSES.map(status => ({
    id: status,
    label: status,
    count: appointments.filter(appointment => appointment.status === status).length
  }));
}

export function countByBranch(appointments: AppointmentReportRecord[], branches: BranchRecord[]): ReportCount[] {
  const totals = new Map<string, number>();
  const names = new Map(branches.map(branch => [branch.id, branch.name]));
  for (const appointment of appointments) {
    totals.set(appointment.branchId, (totals.get(appointment.branchId) ?? 0) + 1);
    if (!names.has(appointment.branchId)) names.set(appointment.branchId, appointment.branchName || appointment.branchId);
  }
  return [...names.entries()]
    .map(([id, label]) => ({ id, label, count: totals.get(id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function monthKey(dateKey: string) {
  return dateKey.slice(0, 7);
}

function formatTrendKey(key: string, monthly: boolean) {
  const [year, month, day = '01'] = key.split('-');
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'UTC', month: 'short', day: monthly ? undefined : 'numeric', ...(monthly ? { year: '2-digit' as const } : {})
  }).format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))));
}

export function appointmentTrend(
  appointments: AppointmentReportRecord[],
  dateFrom: string,
  dateTo: string
): ReportTrendPoint[] {
  if (dateFrom && dateTo && dateFrom > dateTo) return [];
  const dates = appointments.map(appointment => appointment.dateKey).filter(key => /^\d{4}-\d{2}-\d{2}$/.test(key)).sort();
  const effectiveFrom = dateFrom || dates[0];
  const effectiveTo = dateTo || dates[dates.length - 1];
  if (!effectiveFrom || !effectiveTo) return [];
  const [fromYear, fromMonth, fromDay] = effectiveFrom.split('-').map(Number);
  const [toYear, toMonth, toDay] = effectiveTo.split('-').map(Number);
  const dayCount = Math.floor((Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay)) / 86_400_000) + 1;
  if (dayCount < 1) return [];
  const monthly = dayCount > 90;
  const counts = new Map<string, number>();
  for (const appointment of appointments) {
    const key = monthly ? monthKey(appointment.dateKey) : appointment.dateKey;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const keys: string[] = [];
  if (monthly) {
    let year = fromYear;
    let month = fromMonth;
    while (year < toYear || (year === toYear && month <= toMonth)) {
      keys.push(`${year}-${String(month).padStart(2, '0')}`);
      month++;
      if (month === 13) { year++; month = 1; }
    }
  } else {
    for (let offset = 0; offset < dayCount; offset++) keys.push(shiftDateKey(effectiveFrom, offset));
  }

  return keys.map(key => ({ key, label: formatTrendKey(key, monthly), count: counts.get(key) ?? 0 }));
}
