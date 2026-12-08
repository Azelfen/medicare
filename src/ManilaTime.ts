export const MANILA_TIME_ZONE = 'Asia/Manila';
export const MIN_BOOKING_DAYS_AHEAD = 1;
export const MAX_BOOKING_DAYS_AHEAD = 60;
export const MAX_SERVICE_DURATION_MINUTES = 120;
export const HOURLY_INTERVAL_MINUTES = 60;

export type ReservationIntervalCount = 1 | 2;

export interface BookingInterval {
  dateKey: string;
  time: string;
  key: string;
}

export type ClinicWeekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

export interface WeeklyAvailabilityWindow {
  start: string;
  end: string;
}

export type WeeklyAvailability = Record<ClinicWeekday, WeeklyAvailabilityWindow | null>;

export function emptyWeeklyAvailability(): WeeklyAvailability {
  return {
    monday: null,
    tuesday: null,
    wednesday: null,
    thursday: null,
    friday: null,
    saturday: null,
    sunday: null
  };
}

export function isValidWeeklyAvailability(value: unknown): value is WeeklyAvailability {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  if (Object.keys(input).length !== weekdays.length || weekdays.some(day => !(day in input))) return false;
  return weekdays.every(day => {
    const window = input[day];
    if (window === null) return true;
    if (!window || typeof window !== 'object' || Array.isArray(window)) return false;
    const entry = window as Record<string, unknown>;
    return Object.keys(entry).length === 2
      && typeof entry.start === 'string'
      && typeof entry.end === 'string'
      && isValidOperatingWindow(entry.start, entry.end);
  });
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

/** Formats an instant as its calendar date in Manila. */
export function manilaDateKey(value: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MANILA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(value);
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Formats a date selected in a calendar without treating it as an instant. */
export function calendarDateKey(value: Date): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

export function isValidDateKey(dateKey: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function utcCalendarDay(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

export function daysFromManilaToday(dateKey: string, now: Date = new Date()): number | null {
  if (!isValidDateKey(dateKey)) return null;
  return utcCalendarDay(dateKey) - utcCalendarDay(manilaDateKey(now));
}

export function bookingDateError(dateKey: string, now: Date = new Date()): string | null {
  const dayOffset = daysFromManilaToday(dateKey, now);
  if (dayOffset === null) return 'Choose a valid appointment date.';
  if (dayOffset < MIN_BOOKING_DAYS_AHEAD) return 'Same-day and past appointments cannot be booked.';
  if (dayOffset > MAX_BOOKING_DAYS_AHEAD) return 'Appointments can be booked up to 60 days in advance.';
  return null;
}

export function isBookableDateKey(dateKey: string, now: Date = new Date()): boolean {
  return bookingDateError(dateKey, now) === null;
}

/** Parses strict 24-hour HH:mm values, optionally allowing 24:00 for a closing boundary. */
export function parseClockMinutes(value: string, allowEndOfDay = false): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (allowEndOfDay && hour === 24 && minute === 0) return 24 * 60;
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

export function isHourlyStart(value: string): boolean {
  const minutes = parseClockMinutes(value);
  return minutes !== null && minutes % HOURLY_INTERVAL_MINUTES === 0;
}

export function parseAppointmentStart(value: string): string | null {
  const twentyFourHour = parseClockMinutes(value);
  if (twentyFourHour !== null) return `${pad(Math.floor(twentyFourHour / 60))}:${pad(twentyFourHour % 60)}`;
  const twelveHour = /^(0?[1-9]|1[0-2]):([0-5]\d) (AM|PM)$/.exec(value);
  if (!twelveHour) return null;
  const hour = Number(twelveHour[1]) % 12 + (twelveHour[3] === 'PM' ? 12 : 0);
  return `${pad(hour)}:${twelveHour[2]}`;
}

/** Returns true when an appointment start is still in the future in Manila time.
 * Invalid date/time data is treated as future so it cannot be marked completed accidentally.
 */
export function isAppointmentStartInFuture(dateKey: string, slot: string, now: Date = new Date()): boolean {
  const start = parseAppointmentStart(slot);
  if (!isValidDateKey(dateKey) || !start) return true;
  const appointmentStart = Date.parse(`${dateKey}T${start}:00+08:00`);
  return !Number.isFinite(appointmentStart) || appointmentStart > now.getTime();
}

export function reservationIntervalCount(durationMinutes: number): ReservationIntervalCount {
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1) {
    throw new RangeError('Service duration must be a positive whole number of minutes.');
  }
  if (durationMinutes > MAX_SERVICE_DURATION_MINUTES) {
    throw new RangeError('Services longer than 120 minutes cannot be booked.');
  }
  return durationMinutes <= HOURLY_INTERVAL_MINUTES ? 1 : 2;
}

export function reservationIntervals(dateKey: string, start: string, durationMinutes: number): BookingInterval[] {
  if (!isValidDateKey(dateKey)) throw new RangeError('Choose a valid appointment date.');
  const startTime = parseAppointmentStart(start);
  if (!startTime || !isHourlyStart(startTime)) throw new RangeError('Appointment start times must be on the hourly schedule.');
  const count = reservationIntervalCount(durationMinutes);
  const startMinutes = parseClockMinutes(startTime);
  if (startMinutes === null || startMinutes + count * HOURLY_INTERVAL_MINUTES > 24 * 60) {
    throw new RangeError('The service reservation extends beyond the selected date.');
  }
  return Array.from({ length: count }, (_, index) => {
    const total = startMinutes + index * HOURLY_INTERVAL_MINUTES;
    const time = `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
    return { dateKey, time, key: `${dateKey}|${time}` };
  });
}

export function isValidOperatingWindow(open: string, close: string): boolean {
  const openAt = parseClockMinutes(open);
  const closeAt = parseClockMinutes(close, true);
  return openAt !== null && closeAt !== null && openAt < closeAt;
}

export function isReservationWithinOperatingHours(start: string, durationMinutes: number, open: string, close: string): boolean {
  const startTime = parseAppointmentStart(start);
  const startAt = startTime ? parseClockMinutes(startTime) : null;
  const openAt = parseClockMinutes(open);
  const closeAt = parseClockMinutes(close, true);
  const count = reservationIntervalCount(durationMinutes);
  return startAt !== null && openAt !== null && closeAt !== null
    && isHourlyStart(startTime!)
    && startAt >= openAt
    && startAt + count * HOURLY_INTERVAL_MINUTES <= closeAt;
}

export function hourlyBookingStartLabels(open: string, close: string, durationMinutes: number): string[] {
  const count = reservationIntervalCount(durationMinutes);
  if (!isValidOperatingWindow(open, close)) return [];
  const openAt = parseClockMinutes(open)!;
  const closeAt = parseClockMinutes(close, true)!;
  const firstStart = Math.ceil(openAt / HOURLY_INTERVAL_MINUTES) * HOURLY_INTERVAL_MINUTES;
  const labels: string[] = [];
  for (let start = firstStart; start + count * HOURLY_INTERVAL_MINUTES <= closeAt; start += HOURLY_INTERVAL_MINUTES) {
    const hour24 = Math.floor(start / 60);
    const hour12 = hour24 % 12 || 12;
    const period = hour24 >= 12 ? 'PM' : 'AM';
    labels.push(`${pad(hour12)}:00 ${period}`);
  }
  return labels;
}

export function configuredHourlyBookingStartLabels(
  hoursConfigured: boolean,
  open: string,
  close: string,
  durationMinutes: number
): string[] {
  return hoursConfigured ? hourlyBookingStartLabels(open, close, durationMinutes) : [];
}

export function weekdayForDateKey(dateKey: string): 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday' | null {
  if (!isValidDateKey(dateKey)) return null;
  const [year, month, day] = dateKey.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return (['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const)[weekday];
}

export function isOperatingDay(dateKey: string, operatingDays: readonly ClinicWeekday[]): boolean {
  const weekday = weekdayForDateKey(dateKey);
  return weekday !== null && operatingDays.includes(weekday);
}

export function hasConfiguredWeeklyAvailability(availability: WeeklyAvailability): boolean {
  return Object.values(availability).some(window => window !== null
    && isValidOperatingWindow(window.start, window.end));
}

export function isWithinWeeklyAvailability(
  dateKey: string,
  start: string,
  durationMinutes: number,
  availability: WeeklyAvailability
): boolean {
  const weekday = weekdayForDateKey(dateKey);
  if (!weekday) return false;
  try {
    const window = availability[weekday];
    return window !== null && isReservationWithinOperatingHours(start, durationMinutes, window.start, window.end);
  } catch {
    return false;
  }
}
