import assert from 'node:assert/strict';
import {
  bookingDateError,
  configuredHourlyBookingStartLabels,
  hasConfiguredWeeklyAvailability,
  hourlyBookingStartLabels,
  isOperatingDay,
  emptyWeeklyAvailability,
  isBookableDateKey,
  isValidWeeklyAvailability,
  isWithinWeeklyAvailability,
  manilaDateKey,
  reservationIntervalCount,
  reservationIntervals
} from '../src/ManilaTime.ts';
import {
  createReservationLedger,
  moveLedgerIntervals,
  releaseLedgerIntervals,
  reserveLedgerIntervals,
  ReservationConflictError
} from '../src/ReservationLedger.ts';

const now = new Date('2026-12-01T16:30:00.000Z'); // Dec 2 in Manila
assert.equal(manilaDateKey(now), '2026-12-02');
assert.equal(bookingDateError('2026-12-02', now), 'Same-day and past appointments cannot be booked.');
assert.equal(bookingDateError('2026-12-03', now), null);
assert.equal(bookingDateError('2027-01-31', now), null); // Day 60, inclusive
assert.equal(bookingDateError('2027-02-01', now), 'Appointments can be booked up to 60 days in advance.');
assert.equal(isBookableDateKey('2026-12-01', now), false);

assert.equal(reservationIntervalCount(20), 1);
assert.equal(reservationIntervalCount(60), 1);
assert.equal(reservationIntervalCount(61), 2);
assert.equal(reservationIntervalCount(120), 2);
assert.throws(() => reservationIntervalCount(121), /120 minutes/);
assert.deepEqual(reservationIntervals('2026-12-03', '09:00 AM', 61).map(item => item.time), ['09:00', '10:00']);
assert.throws(() => reservationIntervals('2026-12-03', '09:30 AM', 30), /hourly schedule/);

assert.deepEqual(hourlyBookingStartLabels('08:00', '18:00', 60).slice(0, 2), ['08:00 AM', '09:00 AM']);
assert.equal(hourlyBookingStartLabels('08:00', '18:00', 60).at(-1), '05:00 PM');
assert.equal(hourlyBookingStartLabels('08:00', '18:00', 120).at(-1), '04:00 PM');
assert.deepEqual(hourlyBookingStartLabels('08:30', '10:00', 60), ['09:00 AM']);
assert.deepEqual(hourlyBookingStartLabels('not-configured', '18:00', 60), []);
assert.deepEqual(configuredHourlyBookingStartLabels(false, '08:00', '18:00', 60), []);
assert.deepEqual(configuredHourlyBookingStartLabels(true, '08:00', '18:00', 60).slice(0, 2), ['08:00 AM', '09:00 AM']);
assert.equal(isOperatingDay('2026-12-07', ['monday']), true);
assert.equal(isOperatingDay('2026-12-08', ['monday']), false);
assert.equal(isOperatingDay('invalid', ['monday']), false);
const doctorWindows = { monday: null, tuesday: null, wednesday: null, thursday: { start: '09:00', end: '11:00' }, friday: null, saturday: null, sunday: null };
const noDoctorWindows = emptyWeeklyAvailability();
assert.equal(isValidWeeklyAvailability(doctorWindows), true);
assert.equal(isValidWeeklyAvailability({ ...doctorWindows, holiday: { start: '12:00', end: '13:00' } }), false);
assert.equal(isValidWeeklyAvailability({ ...doctorWindows, thursday: { start: '09:00', end: '09:00' } }), false);
assert.equal(hasConfiguredWeeklyAvailability(noDoctorWindows), false);
assert.equal(isWithinWeeklyAvailability('2026-12-03', '09:00', 120, doctorWindows), true);
assert.equal(isWithinWeeklyAvailability('2026-12-03', '10:00', 120, doctorWindows), false);
assert.equal(isWithinWeeklyAvailability('2026-12-04', '09:00', 60, doctorWindows), false);
assert.equal(isWithinWeeklyAvailability('2026-12-03', '09:00', 60, noDoctorWindows), false);

const ledger = createReservationLedger('branch-a', '2026-12-03');
const withFirst = reserveLedgerIntervals(ledger, 'doctor-a', '09:00', 120, 'appt-1');
assert.equal(withFirst.reservations['doctor-a__0900'], 'appt-1');
assert.equal(withFirst.reservations['doctor-a__1000'], 'appt-1');
assert.throws(() => reserveLedgerIntervals(withFirst, 'doctor-a', '10:00', 60, 'appt-2'), ReservationConflictError);
const withOtherDoctor = reserveLedgerIntervals(withFirst, 'doctor-b', '09:00', 60, 'appt-3');
const moved = moveLedgerIntervals(withOtherDoctor, 'appt-1',
  { doctorId: 'doctor-a', start: '09:00', durationMinutes: 120 },
  { doctorId: 'doctor-a', start: '10:00', durationMinutes: 60 });
assert.equal(moved.reservations['doctor-a__0900'], undefined);
assert.equal(moved.reservations['doctor-a__1000'], 'appt-1');
assert.equal(moved.reservations['doctor-b__0900'], 'appt-3');
assert.deepEqual(releaseLedgerIntervals(moved, 'doctor-a', '10:00', 60, 'appt-1').reservations, {
  'doctor-b__0900': 'appt-3'
});

console.log('Booking domain tests passed.');
