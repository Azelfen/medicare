import { randomUUID } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import { deleteApp, initializeApp as initializeClientApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  collection,
  collectionGroup,
  connectFirestoreEmulator,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  FieldPath,
  getDoc,
  getDocs,
  getFirestore,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore as getAdminFirestore, Timestamp as AdminTimestamp } from 'firebase-admin/firestore';

const projectId = 'demo-medicare';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
if (process.env.GCLOUD_PROJECT !== projectId || authHost !== '127.0.0.1:9099' || firestoreHost !== '127.0.0.1:8080') {
  throw new Error('Refusing to run: expected Firebase Auth and Firestore emulators on 127.0.0.1 ports 9099/8080 and project demo-medicare.');
}

const adminApp = initializeAdminApp({ projectId }, `rules-test-admin-${randomUUID()}`);
const adminAuth = getAdminAuth(adminApp);
const adminDb = getAdminFirestore(adminApp);
const clientApp = initializeClientApp({ apiKey: 'emulator-only-fake-key', authDomain: 'localhost', projectId }, `rules-test-client-${randomUUID()}`);
const auth = getAuth(clientApp);
const db = getFirestore(clientApp);
connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
connectFirestoreEmulator(db, '127.0.0.1', 8080);

const nonce = randomUUID().replaceAll('-', '').slice(0, 12);
const ids = {
  branches: { one: `rule-test-${nonce}-branch-one`, two: `rule-test-${nonce}-branch-two`, closed: `rule-test-${nonce}-branch-closed` },
  doctors: { one: `rule-test-${nonce}-doctor-one`, two: `rule-test-${nonce}-doctor-two` },
  services: { active: `rule-test-${nonce}-service-active`, inactive: `rule-test-${nonce}-service-inactive`, paused: `rule-test-${nonce}-service-paused`, additional: `rule-test-${nonce}-service-additional` },
  ledgers: { open: `rule-test-${nonce}-branch-one__2099-04-08`, occupied: `rule-test-${nonce}-branch-one__2099-04-09` },
  users: { admin: `rule-test-${nonce}-admin`, otherAdmin: `rule-test-${nonce}-other-admin`, patient: `rule-test-${nonce}-patient`, registering: `rule-test-${nonce}-registering`, staff: `rule-test-${nonce}-staff`, inactive: `rule-test-${nonce}-inactive`, pending: `rule-test-${nonce}-pending`, incomplete: `rule-test-${nonce}-incomplete`, invalidBranch: `rule-test-${nonce}-invalid-branch`, missingBranch: `rule-test-${nonce}-missing-branch`, createdStaff: `rule-test-${nonce}-created-staff`, forgedAdmin: `rule-test-${nonce}-forged-admin` },
  appointments: { requested: `rule-test-${nonce}-requested`, otherBranch: `rule-test-${nonce}-other-branch`, patient: `rule-test-${nonce}-patient-appt`, notMine: `rule-test-${nonce}-not-mine`, cancelRequested: `rule-test-${nonce}-cancel-requested`, cancelUpcoming: `rule-test-${nonce}-cancel-upcoming`, alreadyCancelled: `rule-test-${nonce}-already-cancelled`, adminChange: `rule-test-${nonce}-admin-change` },
  changes: { adminPending: `rule-test-${nonce}-admin-pending-change` },
};
const testEmail = id => `${id}@example.invalid`;
const password = `T-${randomUUID()}-9a!`;

async function createAccount(uid, role, profile = {}) {
  const email = testEmail(uid);
  await adminAuth.createUser({ uid, email, password, emailVerified: true });
  await adminDb.collection('users').doc(uid).set({
    name: `Rules ${role}`,
    email,
    role,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...(role === 'staff' ? { provisioningId: randomUUID() } : {}),
    ...profile,
  });
  return email;
}

async function seed() {
  const branchOne = { order: 1, name: 'Rules Branch One', address: 'One Street', phone: '09123456789', hours: '09:00-17:00', active: true };
  const branchTwo = { ...branchOne, order: 2, name: 'Rules Branch Two' };
  const closedBranch = { ...branchOne, order: 3, name: 'Rules Closed Branch', active: false };
  await Promise.all([
    adminDb.collection('branches').doc(ids.branches.one).set(branchOne),
    adminDb.collection('branches').doc(ids.branches.two).set(branchTwo),
    adminDb.collection('branches').doc(ids.branches.closed).set(closedBranch),
    adminDb.collection('doctors').doc(ids.doctors.one).set({ name: 'Rules Doctor One', specialty: 'General', branchId: ids.branches.one, days: 'Monday', active: true }),
    adminDb.collection('doctors').doc(ids.doctors.two).set({ name: 'Rules Doctor Two', specialty: 'General', branchId: ids.branches.two, days: 'Tuesday', active: true }),
    adminDb.collection('schedules').doc(ids.branches.one).set({ open: '09:00', close: '17:00', duration: 30, operatingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'], blockedSlots: [], closedDates: [] }),
    adminDb.collection('schedules').doc(ids.branches.two).set({ open: '09:00', close: '17:00', duration: 30, operatingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'], blockedSlots: [], closedDates: [] }),
    adminDb.collection('services').doc(ids.services.active).set({ name: 'Rules Active Service', description: '', durationMinutes: 30, requirements: '', active: true, createdAt: new Date(), updatedAt: new Date() }),
    adminDb.collection('services').doc(ids.services.inactive).set({ name: 'Rules Inactive Service', description: '', durationMinutes: 30, requirements: '', active: false, createdAt: new Date(), updatedAt: new Date() }),
    adminDb.collection('services').doc(ids.services.paused).set({ name: 'Rules Paused Service', description: '', durationMinutes: 45, requirements: '', active: true, createdAt: new Date(), updatedAt: new Date() }),
    adminDb.collection('services').doc(ids.services.additional).set({ name: 'Rules Additional Active Service', description: '', durationMinutes: 60, requirements: '', active: true, createdAt: new Date(), updatedAt: new Date() }),
  ]);
  await Promise.all([
    adminDb.doc(`services/${ids.services.active}/branches/${ids.branches.one}`).set({ branchId: ids.branches.one, enabled: true, doctorIds: [ids.doctors.one], updatedAt: new Date() }),
    adminDb.doc(`services/${ids.services.active}/branches/${ids.branches.two}`).set({ branchId: ids.branches.two, enabled: true, doctorIds: [ids.doctors.two], updatedAt: new Date() }),
    adminDb.doc(`services/${ids.services.inactive}/branches/${ids.branches.one}`).set({ branchId: ids.branches.one, enabled: false, doctorIds: [], updatedAt: new Date() }),
    adminDb.doc(`services/${ids.services.active}/branchAssignments/${ids.branches.one}`).set({ serviceId: ids.services.active, branchId: ids.branches.one, serviceActive: true, enabled: true, doctorIds: [ids.doctors.one], updatedAt: new Date() }),
    adminDb.doc(`services/${ids.services.active}/branchAssignments/${ids.branches.two}`).set({ serviceId: ids.services.active, branchId: ids.branches.two, serviceActive: true, enabled: true, doctorIds: [ids.doctors.two], updatedAt: new Date() }),
    adminDb.doc(`services/${ids.services.inactive}/branchAssignments/${ids.branches.one}`).set({ serviceId: ids.services.inactive, branchId: ids.branches.one, serviceActive: false, enabled: true, doctorIds: [], updatedAt: new Date() }),
    adminDb.doc(`services/${ids.services.paused}/branchAssignments/${ids.branches.one}`).set({ serviceId: ids.services.paused, branchId: ids.branches.one, serviceActive: true, enabled: false, doctorIds: [ids.doctors.one], updatedAt: new Date() }),
    adminDb.doc(`services/${ids.services.additional}/branchAssignments/${ids.branches.one}`).set({ serviceId: ids.services.additional, branchId: ids.branches.one, serviceActive: true, enabled: true, doctorIds: [ids.doctors.one], updatedAt: new Date() }),
    adminDb.collection('slots').doc(ids.ledgers.occupied).set({ branchId: ids.branches.one, dateKey: '2099-04-09', schemaVersion: 2, reservations: { 'legacy__0900': 'existing-reference' }, blockedIntervals: {}, isClosed: false, closedReason: null, lastMutation: null }),
  ]);
  const emails = {};
  emails.admin = await createAccount(ids.users.admin, 'admin');
  emails.otherAdmin = await createAccount(ids.users.otherAdmin, 'admin');
  emails.patient = await createAccount(ids.users.patient, 'patient');
  emails.registering = testEmail(ids.users.registering);
  await adminAuth.createUser({ uid: ids.users.registering, email: emails.registering, password, emailVerified: true });
  emails.staff = await createAccount(ids.users.staff, 'staff', { branchId: ids.branches.one, active: true, provisioningStatus: 'complete' });
  emails.inactive = await createAccount(ids.users.inactive, 'staff', { branchId: ids.branches.one, active: false, provisioningStatus: 'complete' });
  emails.pending = await createAccount(ids.users.pending, 'staff', { branchId: ids.branches.one, active: true, provisioningStatus: 'pending' });
  emails.incomplete = await createAccount(ids.users.incomplete, 'staff', { branchId: ids.branches.one, active: true, provisioningStatus: 'auth-created' });
  emails.invalidBranch = await createAccount(ids.users.invalidBranch, 'staff', { branchId: ids.branches.closed, active: true, provisioningStatus: 'complete' });
  emails.missingBranch = await createAccount(ids.users.missingBranch, 'staff', { branchId: `rule-test-${nonce}-missing`, active: true, provisioningStatus: 'complete' });

  const appointmentBase = {
    uid: ids.users.patient,
    branchName: branchOne.name,
    branchAddress: branchOne.address,
    branchPhone: branchOne.phone,
    dateKey: '2099-04-05',
    slot: '09:00',
    slotKey: '0900',
    fullName: 'Rules Patient',
    email: emails.patient,
    phone: '09123456789',
    reason: 'Rules test only',
    createdAt: new Date(),
  };
  const oneAppt = { ...appointmentBase, reference: ids.appointments.requested, branchId: ids.branches.one, status: 'Requested' };
  const otherAppt = { ...appointmentBase, reference: ids.appointments.otherBranch, branchId: ids.branches.two, branchName: branchTwo.name, status: 'Requested' };
  const patientAppt = { ...appointmentBase, reference: ids.appointments.patient, branchId: ids.branches.one, status: 'Requested' };
  const notMineAppt = { ...appointmentBase, reference: ids.appointments.notMine, uid: `rule-test-${nonce}-other-patient`, branchId: ids.branches.one, status: 'Requested' };
  const cancelRequested = { ...appointmentBase, reference: ids.appointments.cancelRequested, branchId: ids.branches.one, dateKey: '2099-04-07', slot: '10:00', slotKey: '1000', status: 'Requested' };
  const cancelUpcoming = { ...appointmentBase, reference: ids.appointments.cancelUpcoming, branchId: ids.branches.one, dateKey: '2099-04-07', slot: '10:30', slotKey: '1030', status: 'Upcoming' };
  const alreadyCancelled = { ...appointmentBase, reference: ids.appointments.alreadyCancelled, branchId: ids.branches.one, dateKey: '2099-04-07', slot: '11:00', slotKey: '1100', status: 'Cancelled' };
  const adminChange = { ...appointmentBase, reference: ids.appointments.adminChange, branchId: ids.branches.one, status: 'Upcoming', pendingChangeId: ids.changes.adminPending };
  await Promise.all([
    adminDb.collection('appointments').doc(oneAppt.reference).set(oneAppt),
    adminDb.collection('appointments').doc(otherAppt.reference).set(otherAppt),
    adminDb.collection('appointments').doc(patientAppt.reference).set(patientAppt),
    adminDb.collection('appointments').doc(notMineAppt.reference).set(notMineAppt),
    adminDb.collection('appointments').doc(cancelRequested.reference).set(cancelRequested),
    adminDb.collection('appointments').doc(cancelUpcoming.reference).set(cancelUpcoming),
    adminDb.collection('appointments').doc(alreadyCancelled.reference).set(alreadyCancelled),
    adminDb.collection('appointments').doc(adminChange.reference).set(adminChange),
    adminDb.doc(`appointments/${adminChange.reference}/changes/${ids.changes.adminPending}`).set({
      kind: 'cancellation', status: 'pending', branchId: ids.branches.one, reason: 'Patient requested cancellation', createdAt: new Date(),
    }),
    adminDb.collection('slots').doc(`${ids.branches.one}_2099-04-05_0900`).set({ branchId: ids.branches.one, dateKey: '2099-04-05', slotKey: '0900', slot: '09:00', reference: oneAppt.reference }),
    adminDb.collection('slots').doc(`${ids.branches.two}_2099-04-05_0900`).set({ branchId: ids.branches.two, dateKey: '2099-04-05', slotKey: '0900', slot: '09:00', reference: otherAppt.reference }),
    adminDb.collection('slots').doc(`${ids.branches.one}_2099-04-05_0930`).set({ branchId: ids.branches.one, dateKey: '2099-04-05', slotKey: '0930', slot: '09:30', reference: patientAppt.reference }),
    adminDb.collection('slots').doc(`${ids.branches.one}_2099-04-07_1000`).set({ branchId: ids.branches.one, dateKey: '2099-04-07', slotKey: '1000', slot: '10:00', reference: cancelRequested.reference }),
    adminDb.collection('slots').doc(`${ids.branches.one}_2099-04-07_1030`).set({ branchId: ids.branches.one, dateKey: '2099-04-07', slotKey: '1030', slot: '10:30', reference: cancelUpcoming.reference }),
    adminDb.collection('slots').doc(`${ids.branches.one}_2099-04-07_1100`).set({ branchId: ids.branches.one, dateKey: '2099-04-07', slotKey: '1100', slot: '11:00', reference: alreadyCancelled.reference }),
  ]);
  return emails;
}

async function expectAllowed(label, operation) {
  try { await operation(); console.log(`PASS ${label}`); }
  catch (error) { throw new Error(`Expected allowed: ${label}; received ${error.code ?? error.message}`, { cause: error }); }
}

async function expectDenied(label, operation) {
  try { await operation(); }
  catch (error) {
    if (error.code === 'permission-denied' || error.code === 'auth/insufficient-permission') {
      console.log(`PASS ${label} (denied)`);
      return;
    }
    throw new Error(`Expected permission denied: ${label}; received ${error.code ?? error.message}`, { cause: error });
  }
  throw new Error(`Expected permission denied: ${label}; operation was allowed.`);
}

async function assertNoPatientActivity(reference) {
  const appointment = await adminDb.doc(`appointments/${reference}`).get();
  const activity = await adminDb.collection('activityLogs').where('targetId', '==', reference).get();
  if (appointment.data()?.lastActivityId || !activity.empty) {
    throw new Error(`Patient appointment ${reference} unexpectedly has an activity event or pointer.`);
  }
}

function staffAppointmentActivity(activityId, action, targetId, branchId, branchName, actorUid, actorName = 'Rules staff') {
  return {
    actorUid, actorName, actorRole: 'staff', action,
    targetType: 'appointment', targetId, targetName: 'Appointment', branchId, branchName,
    createdAt: serverTimestamp(),
  };
}

async function as(email, callback) {
  await signInWithEmailAndPassword(auth, email, password);
  try { await callback(); }
  finally { await signOut(auth); }
}

async function commitAdminStaffUpdate(uid, action, changes) {
  const before = (await adminDb.doc(`users/${uid}`).get()).data();
  const branchId = changes.branchId ?? before.branchId;
  const targetName = changes.name ?? before.name;
  const branchName = (await adminDb.doc(`branches/${branchId}`).get()).data().name;
  const activityId = `rule-test-${nonce}-staff-update-${randomUUID()}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', uid), { ...changes, updatedAt: serverTimestamp(), lastActivityId: activityId });
  batch.set(doc(db, 'activityLogs', activityId), {
    actorUid: ids.users.admin, actorName: 'Rules admin', actorRole: 'admin', action,
    targetType: 'staff', targetId: uid, targetName, branchId, branchName,
    createdAt: serverTimestamp(),
  });
  return batch.commit();
}

async function updateScheduleWithActivity(branchId, changes) {
  const branch = (await adminDb.doc(`branches/${branchId}`).get()).data();
  if (!branch) throw new Error(`Schedule branch ${branchId} is missing.`);
  const activityId = `rule-test-${nonce}-schedule-update-${randomUUID()}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'schedules', branchId), { ...changes, lastActivityId: activityId });
  batch.set(doc(db, 'activityLogs', activityId), {
    actorUid: ids.users.admin,
    actorName: 'Rules admin',
    actorRole: 'admin',
    action: 'schedule.updated',
    targetType: 'schedule',
    targetId: branchId,
    targetName: 'Branch schedule',
    branchId,
    branchName: branch.name,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

async function writeStaffScheduleException(dateKey, action, changes, create = false) {
  const activityId = `rule-test-${nonce}-staff-schedule-${randomUUID()}`;
  const ledgerRef = doc(db, 'slots', `${ids.branches.one}__${dateKey}`);
  const activityRef = doc(db, 'activityLogs', activityId);
  const targetName = ['schedule.closed', 'schedule.reopened'].includes(action)
    ? `Branch closure ${dateKey}` : `Schedule exceptions ${dateKey}`;
  const batch = writeBatch(db);
  if (create) batch.set(ledgerRef, { ...changes, lastActivityId: activityId });
  else batch.update(ledgerRef, { ...changes, lastActivityId: activityId });
  batch.set(activityRef, {
    actorUid: ids.users.staff,
    actorName: 'Rules staff',
    actorRole: 'staff',
    action,
    targetType: 'schedule',
    targetId: dateKey,
    targetName,
    branchId: ids.branches.one,
    branchName: 'Rules Branch One',
    createdAt: serverTimestamp(),
  });
  return batch.commit();
}

async function writeStaffAppointmentTransition(reference, status, slotId) {
  const current = (await adminDb.doc(`appointments/${reference}`).get()).data();
  if (!current) throw new Error(`Appointment ${reference} fixture is missing.`);
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) throw new Error('Staff transition test requires an authenticated actor.');
  const profile = (await adminDb.doc(`users/${actorUid}`).get()).data();
  const activityId = `rule-test-${nonce}-staff-appointment-${randomUUID()}`;
  const action = status === 'Upcoming' ? 'appointment.approved'
    : status === 'Completed' ? 'appointment.completed' : 'appointment.cancelled';
  const batch = writeBatch(db);
  batch.update(doc(db, 'appointments', reference), {
    status, lastActivityId: activityId, updatedAt: serverTimestamp()
  });
  if (slotId) batch.delete(doc(db, 'slots', slotId));
  batch.set(doc(db, 'activityLogs', activityId), {
    actorUid, actorName: profile.name, actorRole: 'staff', action,
    targetType: 'appointment', targetId: reference, targetName: 'Appointment',
    branchId: current.branchId, branchName: current.branchName, createdAt: serverTimestamp(),
  });
  return batch.commit();
}

async function testPublicAndStaffReads() {
  await expectAllowed('public branch reads remain available', async () => {
    await getDoc(doc(db, 'branches', ids.branches.one));
    await getDocs(collection(db, 'branches'));
  });
  await expectAllowed('public doctor and schedule browsing remains available', async () => {
    await getDocs(collection(db, 'doctors'));
    await getDoc(doc(db, 'schedules', ids.branches.one));
  });
  await expectAllowed('public active service reads remain available', async () => {
    await getDoc(doc(db, 'services', ids.services.active));
  });
  await expectDenied('public booking cannot fall back to a legacy assignment when a current assignment exists', () =>
    getDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.one)));
  await expectAllowed('public booking can query current assignments by exact branch document IDs', async () => {
    for (const branchId of [ids.branches.one, ids.branches.two]) {
      const assignments = await getDocs(query(
        collection(db, 'services', ids.services.active, 'branchAssignments'),
        where(documentId(), '==', branchId),
        where('branchId', '==', branchId),
        where('enabled', '==', true),
        where('serviceActive', '==', true)
      ));
      if (assignments.size !== 1 || assignments.docs[0].id !== branchId) {
        throw new Error(`Expected one enabled service assignment for branch ${branchId}.`);
      }
    }
  });
  await expectAllowed('public booking can query legacy assignments by exact branch document IDs', async () => {
    const assignments = await getDocs(query(
      collection(db, 'services', ids.services.active, 'branches'),
      where(documentId(), '==', ids.branches.one),
      where('branchId', '==', ids.branches.one),
      where('enabled', '==', true)
    ));
    if (assignments.size !== 1 || assignments.docs[0].id !== ids.branches.one) {
      throw new Error('Expected the enabled legacy assignment to match its branch document ID.');
    }
  });
  await expectDenied('public inactive service is denied', () => getDoc(doc(db, 'services', ids.services.inactive)));
  await expectDenied('public disabled-branch service assignment is denied', () => getDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.closed)));

  await as(emails.staff, async () => {
    await expectAllowed('active Staff can read only assigned branch', () => getDoc(doc(db, 'branches', ids.branches.one)));
    await expectDenied('active Staff cannot read another branch', () => getDoc(doc(db, 'branches', ids.branches.two)));
    await expectDenied('Staff cannot list all branches', () => getDocs(collection(db, 'branches')));
    await expectAllowed('Staff can query doctors within assigned branch', () => getDocs(query(collection(db, 'doctors'), where('branchId', '==', ids.branches.one))));
    const doctorAvailability = { monday: { start: '09:00', end: '13:00' }, tuesday: null, wednesday: null, thursday: null, friday: null, saturday: null, sunday: null };
    const emptyDoctorAvailability = { monday: null, tuesday: null, wednesday: null, thursday: null, friday: null, saturday: null, sunday: null };
    await expectDenied('Rules reject a nested weekday update before a missing weekly map is initialized', () => updateDoc(
      doc(db, 'doctors', ids.doctors.one), new FieldPath('availabilityWindows', 'monday'), doctorAvailability.monday
    ));
    await expectAllowed('Staff can initialize a missing weekly map and save its first weekday', async () => {
      const doctorRef = doc(db, 'doctors', ids.doctors.one);
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(doctorRef);
        if (!snapshot.exists()) throw new Error('Doctor fixture is missing.');
        if (!('availabilityWindows' in snapshot.data())) {
          transaction.update(doctorRef, { availabilityWindows: emptyDoctorAvailability });
        }
      });
      await updateDoc(doctorRef, new FieldPath('availabilityWindows', 'monday'), doctorAvailability.monday);
      deepStrictEqual((await getDoc(doctorRef)).data().availabilityWindows, {
        monday: doctorAvailability.monday, tuesday: null, wednesday: null, thursday: null,
        friday: null, saturday: null, sunday: null,
      });
    });
    await expectAllowed('Staff can update one valid weekday window', () => updateDoc(
      doc(db, 'doctors', ids.doctors.one), new FieldPath('availabilityWindows', 'tuesday'), { start: '10:00', end: '16:00' }
    ));
    await expectAllowed('Staff can save selected weekdays independently without replacing other days', async () => {
      const doctorRef = doc(db, 'doctors', ids.doctors.one);
      const weekdayHours = { start: '09:00', end: '17:00' };
      for (const day of ['monday', 'wednesday', 'friday']) {
        await updateDoc(doctorRef, new FieldPath('availabilityWindows', day), weekdayHours);
      }
      await updateDoc(doctorRef, new FieldPath('availabilityWindows', 'tuesday'), { start: '10:00', end: '16:00' });
      deepStrictEqual((await getDoc(doctorRef)).data().availabilityWindows.tuesday, { start: '10:00', end: '16:00' });
      await updateDoc(doctorRef, new FieldPath('availabilityWindows', 'thursday'), { start: '08:00', end: '12:00' });
      await updateDoc(doctorRef, new FieldPath('availabilityWindows', 'thursday'), null);
      await updateDoc(doctorRef, new FieldPath('availabilityWindows', 'thursday'), { start: '11:00', end: '15:00' });
      await updateDoc(doctorRef, new FieldPath('availabilityWindows', 'monday'), null);
      await updateDoc(doctorRef, new FieldPath('availabilityWindows', 'tuesday'), null);
      await updateDoc(doctorRef, new FieldPath('availabilityWindows', 'monday'), weekdayHours);
      const saved = (await getDoc(doctorRef)).data().availabilityWindows;
      deepStrictEqual(saved, {
        monday: weekdayHours,
        tuesday: null,
        wednesday: weekdayHours,
        thursday: { start: '11:00', end: '15:00' },
        friday: weekdayHours,
        saturday: null,
        sunday: null,
      });
    });
    await expectDenied('Staff availability rejects malformed start times', () => updateDoc(doc(db, 'doctors', ids.doctors.one), new FieldPath('availabilityWindows', 'monday'), { start: '9:00', end: '13:00' }));
    await expectDenied('Staff availability requires end later than start', () => updateDoc(doc(db, 'doctors', ids.doctors.one), new FieldPath('availabilityWindows', 'monday'), { start: '13:00', end: '13:00' }));
    await expectDenied('Staff availability rejects unexpected window fields', () => updateDoc(doc(db, 'doctors', ids.doctors.one), new FieldPath('availabilityWindows', 'monday'), { start: '09:00', end: '13:00', note: 'extra' }));
    await expectDenied('Staff availability rejects impossible clock values', () => updateDoc(doc(db, 'doctors', ids.doctors.one), new FieldPath('availabilityWindows', 'monday'), { start: '24:00', end: '25:00' }));
    await expectDenied('Staff cannot change a doctor identity with availability', () => updateDoc(doc(db, 'doctors', ids.doctors.one), { name: 'Changed Doctor', availabilityWindows: doctorAvailability }));
    await expectDenied('Staff cannot update another branch doctor availability', () => updateDoc(doc(db, 'doctors', ids.doctors.two), { availabilityWindows: emptyDoctorAvailability }));
    await expectDenied('Staff cannot add unsupported weekday availability keys', () => updateDoc(doc(db, 'doctors', ids.doctors.one), { availabilityWindows: { ...emptyDoctorAvailability, holiday: { start: '09:00', end: '12:00' } } }));
    const unavailableDateKey = '2099-05-07';
    const unavailableDateRef = doc(db, 'doctors', ids.doctors.one, 'branches', ids.branches.one, 'unavailableDates', unavailableDateKey);
    await expectAllowed('Staff can mark an assigned branch doctor unavailable on a future date', () => setDoc(unavailableDateRef, {
      branchId: ids.branches.one, dateKey: unavailableDateKey, createdAt: serverTimestamp(),
    }));
    await expectAllowed('Staff can list unavailable dates only under its assigned doctor branch path', () => getDocs(collection(db, 'doctors', ids.doctors.one, 'branches', ids.branches.one, 'unavailableDates')));
    await expectDenied('Staff cannot list unavailable dates for another branch doctor', () => getDocs(collection(db, 'doctors', ids.doctors.two, 'branches', ids.branches.two, 'unavailableDates')));
    await expectDenied('Staff cannot write an unavailable date under another branch', () => setDoc(
      doc(db, 'doctors', ids.doctors.two, 'branches', ids.branches.two, 'unavailableDates', unavailableDateKey),
      { branchId: ids.branches.two, dateKey: unavailableDateKey, createdAt: serverTimestamp() }
    ));
    await expectDenied('Staff cannot mark a past date unavailable', () => setDoc(
      doc(db, 'doctors', ids.doctors.one, 'branches', ids.branches.one, 'unavailableDates', '2000-01-01'),
      { branchId: ids.branches.one, dateKey: '2000-01-01', createdAt: serverTimestamp() }
    ));
    await expectDenied('Staff cannot modify an existing unavailable date', () => updateDoc(unavailableDateRef, { dateKey: '2099-05-08' }));
    await expectAllowed('Staff can restore availability by removing its branch date block', () => deleteDoc(unavailableDateRef));
    await expectDenied('Staff cannot query doctors across branches', () => getDocs(collection(db, 'doctors')));
    await expectDenied('Staff cannot query doctors for a different branch', () => getDocs(query(collection(db, 'doctors'), where('branchId', '==', ids.branches.two))));
    await expectAllowed('Staff can read assigned branch schedule', () => getDoc(doc(db, 'schedules', ids.branches.one)));
    await expectDenied('Staff cannot read another branch schedule', () => getDoc(doc(db, 'schedules', ids.branches.two)));
    await expectDenied('Staff cannot list all schedules', () => getDocs(collection(db, 'schedules')));
    await expectAllowed('Staff can read an uninitialized ledger path for its branch', () => getDoc(doc(db, 'slots', `${ids.branches.one}__2099-04-15`)));
    await expectDenied('Staff cannot read an uninitialized ledger path for another branch', () => getDoc(doc(db, 'slots', `${ids.branches.two}__2099-04-15`)));
    await expectAllowed('Staff can read active service assigned to branch', () => getDoc(doc(db, 'services', ids.services.active)));
    await expectDenied('Staff cannot list unscoped service directory', () => getDocs(collection(db, 'services')));
    await expectDenied('Staff cannot read inactive service', () => getDoc(doc(db, 'services', ids.services.inactive)));
    await expectAllowed('Staff can read assigned service branch record', () => getDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.one)));
    await expectDenied('Staff cannot read other service branch record', () => getDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.two)));
    await expectAllowed('Staff can read new assigned service branch record', () => getDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.one)));
    await expectAllowed('Staff can read disabled assignment for its active branch service', () => getDoc(doc(db, 'services', ids.services.paused, 'branchAssignments', ids.branches.one)));
    await expectDenied('Staff cannot read new service assignment for another branch', () => getDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.two)));
    await expectDenied('Staff cannot list global service definitions', () => getDocs(query(collection(db, 'services'), where('active', '==', true))));
    await expectAllowed('Staff can list assignments from its own branch-scoped service collection', () => getDocs(query(collection(db, 'services', ids.services.active, 'branches'), where('branchId', '==', ids.branches.one), where('enabled', '==', true))));
    await expectDenied('Staff cannot query another branch service assignment', () => getDocs(query(collection(db, 'services', ids.services.active, 'branches'), where('branchId', '==', ids.branches.two), where('enabled', '==', true))));
    await expectDenied('The legacy branches collection-group query remains denied', () => getDocs(query(collectionGroup(db, 'branches'), where('branchId', '==', ids.branches.one), where('enabled', '==', true))));
    await expectDenied('The legacy branches collection-group query cannot target another branch', () => getDocs(query(collectionGroup(db, 'branches'), where('branchId', '==', ids.branches.two), where('enabled', '==', true))));
    await expectAllowed('Staff can query active-service assignments for its branch including either availability state', async () => {
      const result = await getDocs(query(
        collectionGroup(db, 'branchAssignments'), where('branchId', '==', ids.branches.one),
        where('serviceActive', '==', true)
      ));
      const paths = result.docs.map(item => item.ref.path).sort();
      const expected = [
        `services/${ids.services.active}/branchAssignments/${ids.branches.one}`,
        `services/${ids.services.paused}/branchAssignments/${ids.branches.one}`,
        `services/${ids.services.additional}/branchAssignments/${ids.branches.one}`
      ].sort();
      if (JSON.stringify(paths) !== JSON.stringify(expected)) {
        throw new Error('The Staff collection-group query returned an unassigned or globally inactive service.');
      }
      for (const assignment of result.docs) {
        const serviceReference = assignment.ref.parent.parent;
        if (!serviceReference) throw new Error('A service assignment is missing its parent service reference.');
        await expectAllowed(`Staff can read parent definition for ${serviceReference.id}`, () => getDoc(serviceReference));
      }
      const enabledStates = new Set(result.docs.map(item => item.data().enabled));
      if (!enabledStates.has(true) || !enabledStates.has(false)) {
        throw new Error('Staff must see both enabled and disabled assignments for its branch.');
      }
    });
    await expectDenied('Staff collection-group query cannot target another branch', () => getDocs(query(collectionGroup(db, 'branchAssignments'), where('branchId', '==', ids.branches.two), where('serviceActive', '==', true))));
    await expectDenied('Staff collection-group query cannot omit the active-service constraint', () => getDocs(query(collectionGroup(db, 'branchAssignments'), where('branchId', '==', ids.branches.one), where('enabled', '==', true))));
    await expectAllowed('Staff may update only enabled on its branch assignment', () => updateDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.one), { enabled: false, updatedAt: serverTimestamp() }));
    await expectDenied('Staff cannot change qualified doctor IDs', () => updateDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.one), { doctorIds: [], updatedAt: serverTimestamp() }));
    await expectDenied('Staff cannot change branch ID in assignment', () => updateDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.one), { branchId: ids.branches.two, enabled: true, updatedAt: serverTimestamp() }));
    await expectAllowed('Staff may update only enabled on its new branch assignment', () => updateDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.one), { enabled: false, updatedAt: serverTimestamp() }));
    await expectDenied('Staff cannot change new assignment doctor qualifications', () => updateDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.one), { doctorIds: [], updatedAt: serverTimestamp() }));
    await expectDenied('Staff cannot change the new assignment branch ID', () => updateDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.one), { branchId: ids.branches.two, enabled: true, updatedAt: serverTimestamp() }));
    await expectDenied('Staff cannot change the new assignment active-service marker', () => updateDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.one), { serviceActive: false, updatedAt: serverTimestamp() }));
    await expectAllowed('Staff can create date ledger exception and atomically record it', () => writeStaffScheduleException('2099-04-08', 'schedule.blocked', { branchId: ids.branches.one, dateKey: '2099-04-08', schemaVersion: 2, reservations: {}, blockedIntervals: { '1000': true }, isClosed: false, closedReason: null, lastMutation: null }, true));
    await expectAllowed('Staff can close its branch date with an atomic activity record', () => writeStaffScheduleException('2099-04-08', 'schedule.closed', { isClosed: true, closedReason: 'Staff schedule block', lastMutation: null }));
    await expectAllowed('Staff can reopen its branch date with an atomic activity record', () => writeStaffScheduleException('2099-04-08', 'schedule.reopened', { isClosed: false, closedReason: null, lastMutation: null }));
    await expectAllowed('Staff can unblock its branch time with an atomic activity record', () => writeStaffScheduleException('2099-04-08', 'schedule.unblocked', { blockedIntervals: {}, isClosed: false, closedReason: null, lastMutation: null }));
    const legacyLedgerId = `${ids.branches.one}__2099-04-19`;
    await adminDb.collection('slots').doc(legacyLedgerId).set({
      branchId: ids.branches.one, dateKey: '2099-04-19', schemaVersion: 1, reservations: {},
    });
    await expectAllowed('Staff can initialize missing date-ledger exception fields with atomic activity recording', () => writeStaffScheduleException('2099-04-19', 'schedule.blocked', {
      branchId: ids.branches.one, dateKey: '2099-04-19', schemaVersion: 2, reservations: {},
      blockedIntervals: { '0900': true }, isClosed: false, closedReason: null, lastMutation: null,
    }));
    await expectDenied('Staff cannot create a date ledger for another branch', () => setDoc(doc(db, 'slots', `${ids.branches.two}__2099-04-10`), { branchId: ids.branches.two, dateKey: '2099-04-10', schemaVersion: 2, reservations: {}, blockedIntervals: {}, isClosed: true, closedReason: 'forged', lastMutation: null }));
    await expectDenied('Staff cannot block a date with reservation ownership', () => updateDoc(doc(db, 'slots', ids.ledgers.occupied), { blockedIntervals: { '1000': true } }));
    await expectDenied('Staff cannot close a date with reservation ownership', () => updateDoc(doc(db, 'slots', ids.ledgers.occupied), { isClosed: true, closedReason: 'maintenance' }));
    await expectAllowed('Staff can read only assigned-branch appointments', () => getDoc(doc(db, 'appointments', ids.appointments.requested)));
    await expectDenied('Staff cannot read another branch appointment', () => getDoc(doc(db, 'appointments', ids.appointments.otherBranch)));
    await expectAllowed('Staff can query appointments constrained to assigned branch', () => getDocs(query(collection(db, 'appointments'), where('branchId', '==', ids.branches.one))));
    await expectDenied('Staff cannot list appointments across branches', () => getDocs(collection(db, 'appointments')));
    await expectAllowed('Staff can read assigned-branch slot', () => getDoc(doc(db, 'slots', `${ids.branches.one}_2099-04-05_0900`)));
    await expectDenied('Staff cannot read another branch slot', () => getDoc(doc(db, 'slots', `${ids.branches.two}_2099-04-05_0900`)));
    await expectDenied('Staff cannot create appointments', () => setDoc(doc(db, 'appointments', `rule-test-${nonce}-staff-created`), { reference: `rule-test-${nonce}-staff-created` }));
    await expectDenied('Staff cannot create Staff profiles', () => setDoc(doc(db, 'users', ids.users.forgedAdmin), {
      name: 'Forged Staff', email: `forged-staff-${nonce}@example.invalid`, role: 'staff', branchId: ids.branches.one,
      active: false, provisioningId: randomUUID(), provisioningStatus: 'pending', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await expectDenied('Staff cannot modify their own profile fields', () => updateDoc(doc(db, 'users', ids.users.staff), { name: 'Changed by Staff' }));
    await expectDenied('Staff cannot modify another Staff profile', () => updateDoc(doc(db, 'users', ids.users.inactive), { name: 'Changed by Staff' }));
    await expectDenied('Staff cannot change patient booking details', () => updateDoc(doc(db, 'appointments', ids.appointments.requested), { fullName: 'Changed by Staff' }));
    await expectDenied('Staff cannot cancel without releasing the slot in the same batch', () => updateDoc(doc(db, 'appointments', ids.appointments.cancelRequested), { status: 'Cancelled' }));
    await expectDenied('Staff cannot cancel while deleting a mismatched slot', async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, 'appointments', ids.appointments.cancelRequested), { status: 'Cancelled' });
      batch.delete(doc(db, 'slots', `${ids.branches.one}_2099-04-05_0930`));
      await batch.commit();
    });
    await expectDenied('Staff cannot delete a slot for an already-cancelled appointment', () => import('firebase/firestore').then(({ deleteDoc }) => deleteDoc(doc(db, 'slots', `${ids.branches.one}_2099-04-07_1100`))));
    await expectDenied('Staff cannot cancel another branch appointment or release its slot', async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, 'appointments', ids.appointments.otherBranch), { status: 'Cancelled' });
      batch.delete(doc(db, 'slots', `${ids.branches.two}_2099-04-05_0900`));
      await batch.commit();
    });
    await expectDenied('Staff cannot create or delete slots', async () => {
      const batch = writeBatch(db);
      batch.set(doc(db, 'slots', `${ids.branches.one}_2099-04-05_1000`), { branchId: ids.branches.one, dateKey: '2099-04-05', slotKey: '1000', slot: '10:00', reference: 'x' });
      batch.delete(doc(db, 'slots', `${ids.branches.one}_2099-04-05_0900`));
      await batch.commit();
    });
    await expectAllowed('Staff can cancel Requested appointment and release its exact slot with an atomic activity record', () => writeStaffAppointmentTransition(ids.appointments.cancelRequested, 'Cancelled', `${ids.branches.one}_2099-04-07_1000`));
    await expectAllowed('Staff can cancel Upcoming appointment and release its exact slot with an atomic activity record', () => writeStaffAppointmentTransition(ids.appointments.cancelUpcoming, 'Cancelled', `${ids.branches.one}_2099-04-07_1030`));
    await expectAllowed('Staff can approve a Requested appointment with an atomic activity record', () => writeStaffAppointmentTransition(ids.appointments.requested, 'Upcoming'));
    await expectAllowed('Staff can complete an Upcoming appointment with an atomic activity record', () => writeStaffAppointmentTransition(ids.appointments.requested, 'Completed'));
    await expectDenied('Staff cannot make a terminal appointment transition', () => updateDoc(doc(db, 'appointments', ids.appointments.requested), { status: 'Cancelled' }));
    await expectDenied('Staff cannot modify own role or assignment', () => updateDoc(doc(db, 'users', ids.users.staff), { role: 'admin', branchId: ids.branches.two, active: false, provisioningStatus: 'failed' }));
    await expectDenied('Staff cannot query the Staff directory', () => getDocs(query(collection(db, 'users'), where('role', '==', 'staff'))));
  });

  for (const [label, email] of [['inactive', emails.inactive], ['pending', emails.pending], ['incomplete', emails.incomplete], ['inactive-branch', emails.invalidBranch], ['missing-branch', emails.missingBranch]]) {
    await as(email, async () => {
      await expectDenied(`${label} Staff cannot use public branch read`, () => getDoc(doc(db, 'branches', ids.branches.two)));
      await expectDenied(`${label} Staff cannot read appointments`, () => getDoc(doc(db, 'appointments', ids.appointments.requested)));
      await expectDenied(`${label} Staff cannot read slots`, () => getDoc(doc(db, 'slots', `${ids.branches.one}_2099-04-05_0900`)));
      await expectDenied(`${label} Staff cannot read doctors`, () => getDoc(doc(db, 'doctors', ids.doctors.one)));
      await expectDenied(`${label} Staff cannot read schedules`, () => getDoc(doc(db, 'schedules', ids.branches.one)));
      await expectDenied(`${label} Staff cannot read public services`, () => getDoc(doc(db, 'services', ids.services.active)));
      await expectDenied(`${label} Staff cannot read public service assignments`, () => getDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.two)));
    });
  }
}

async function testPatientAndAdminPermissions() {
  await as(emails.registering, async () => {
    await expectAllowed('Patient can create own patient profile during registration', () => setDoc(doc(db, 'users', ids.users.registering), {
      name: 'New Rules Patient',
      email: emails.registering,
      role: 'patient',
      createdAt: serverTimestamp(),
    }));
  });

  await as(emails.patient, async () => {
    await expectDenied('Patient cannot query the Staff directory', () => getDocs(query(collection(db, 'users'), where('role', '==', 'staff'))));
    await expectDenied('Patient cannot query patient profiles', () => getDocs(query(collection(db, 'users'), where('role', '==', 'patient'))));
    await expectAllowed('Patient can read own user profile', () => getDoc(doc(db, 'users', ids.users.patient)));
    await expectDenied('Patient cannot read another patient profile', () => getDoc(doc(db, 'users', ids.users.registering)));
    await expectDenied('Patient cannot modify a Staff profile', () => updateDoc(doc(db, 'users', ids.users.staff), { name: 'Changed by Patient' }));
    await expectAllowed('Patient can read own appointment', () => getDoc(doc(db, 'appointments', ids.appointments.patient)));
    await expectDenied('Patient cannot read another patient appointment', () => getDoc(doc(db, 'appointments', ids.appointments.notMine)));
    await expectAllowed('Patient can read occupied slots for booking availability', () => getDoc(doc(db, 'slots', `${ids.branches.one}_2099-04-05_0900`)));

    const bookingRef = `rule-test-${nonce}-patient-booking`;
    const bookingSlotId = `${ids.branches.one}_2099-04-06_1000`;
    const booking = {
      reference: bookingRef,
      uid: ids.users.patient,
      branchId: ids.branches.one,
      branchName: 'Rules Branch One',
      branchAddress: 'One Street',
      branchPhone: '09123456789',
      dateKey: '2099-04-06',
      slot: '10:00',
      slotKey: '1000',
      fullName: 'Rules Patient',
      email: emails.patient,
      phone: '09123456789',
      reason: 'Booking flow test',
      status: 'Requested',
      durationMinutes: 60,
      reservationIntervalKeys: ['legacy__1000'],
      createdAt: serverTimestamp(),
    };
    const batch = writeBatch(db);
    batch.set(doc(db, 'appointments', bookingRef), booking);
    batch.set(doc(db, 'slots', bookingSlotId), { branchId: ids.branches.one, dateKey: '2099-04-06', slotKey: '1000', slot: '10:00', reference: bookingRef });
    batch.set(doc(db, 'slots', `${ids.branches.one}__2099-04-06`), {
      branchId: ids.branches.one, dateKey: '2099-04-06', schemaVersion: 2,
      reservations: { 'legacy__1000': bookingRef }, blockedIntervals: {}, isClosed: false, closedReason: null,
      lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: bookingRef },
    });
    await expectAllowed('Patient can book appointment and create linked slot atomically', () => batch.commit());
    await assertNoPatientActivity(bookingRef);

    await expectDenied('Patient cannot overwrite an existing reservation owner', () => updateDoc(
      doc(db, 'slots', `${ids.branches.one}__2099-04-06`),
      {
        reservations: { 'legacy__1000': `${bookingRef}-forged` },
        lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: `${bookingRef}-forged` },
      },
    ));

    const rescheduledRef = `${bookingRef}-rescheduled`;
    const rescheduledSlotId = `${ids.branches.one}_2099-04-06_1100`;
    const rescheduled = { ...booking, reference: rescheduledRef, slot: '11:00', slotKey: '1100', reservationIntervalKeys: ['legacy__1100'], rescheduleReason: 'Rules test reschedule', rescheduledFrom: bookingRef };
    const rescheduleBatch = writeBatch(db);
    rescheduleBatch.update(doc(db, 'appointments', bookingRef), { status: 'Cancelled', updatedAt: serverTimestamp() });
    rescheduleBatch.delete(doc(db, 'slots', bookingSlotId));
    rescheduleBatch.set(doc(db, 'appointments', rescheduledRef), rescheduled);
    rescheduleBatch.set(doc(db, 'slots', rescheduledSlotId), { branchId: ids.branches.one, dateKey: '2099-04-06', slotKey: '1100', slot: '11:00', reference: rescheduledRef });
    rescheduleBatch.update(doc(db, 'slots', `${ids.branches.one}__2099-04-06`), {
      reservations: { 'legacy__1100': rescheduledRef },
      lastMutation: { kind: 'move', key: 'legacy__1100', reference: rescheduledRef, previousKey: 'legacy__1000', previousReference: bookingRef },
    });
    await expectAllowed('Patient can reschedule atomically and release previous slot', () => rescheduleBatch.commit());
    await assertNoPatientActivity(rescheduledRef);

    const cancelBatch = writeBatch(db);
    cancelBatch.update(doc(db, 'appointments', rescheduledRef), { status: 'Cancelled', updatedAt: serverTimestamp() });
    cancelBatch.delete(doc(db, 'slots', rescheduledSlotId));
    cancelBatch.update(doc(db, 'slots', `${ids.branches.one}__2099-04-06`), {
      reservations: {}, lastMutation: { kind: 'release', key: 'legacy__1100', reference: rescheduledRef },
    });
    await expectAllowed('Patient can cancel and release linked slot atomically', () => cancelBatch.commit());
    await assertNoPatientActivity(rescheduledRef);

    const legacyReference = `rule-test-${nonce}-legacy-cancel`;
    const legacySlotId = `${ids.branches.one}_2099-04-12_1000`;
    await adminDb.collection('appointments').doc(legacyReference).set({
      reference: legacyReference,
      uid: ids.users.patient,
      branchId: ids.branches.one,
      branchName: 'Rules Branch One',
      branchAddress: 'One Street',
      branchPhone: '09123456789',
      dateKey: '2099-04-12',
      slot: '10:00',
      slotKey: '1000',
      fullName: 'Legacy Rules Patient',
      email: emails.patient,
      phone: '09123456789',
      reason: 'Legacy cancellation compatibility',
      status: 'Requested',
      createdAt: new Date(),
    });
    await adminDb.collection('slots').doc(legacySlotId).set({
      branchId: ids.branches.one, dateKey: '2099-04-12', slotKey: '1000', slot: '10:00', reference: legacyReference,
    });
    const legacyCancelBatch = writeBatch(db);
    legacyCancelBatch.update(doc(db, 'appointments', legacyReference), {
      status: 'Cancelled', updatedAt: serverTimestamp(),
    });
    legacyCancelBatch.delete(doc(db, 'slots', legacySlotId));
    await expectAllowed('Patient can cancel a legacy appointment without a reservation ledger', () => legacyCancelBatch.commit());

    const legacyBlockedDate = '2099-04-20';
    const legacyClosedDate = '2099-04-21';
    await adminDb.collection('schedules').doc(ids.branches.one).update({
      blockedSlots: [`${legacyBlockedDate}|10:00 AM`],
      closedDates: [{ dateKey: legacyClosedDate, reason: 'Legacy closure fixture' }],
    });
    const bypassReference = `rule-test-${nonce}-legacy-closure-bypass`;
    const bypassBatch = writeBatch(db);
    bypassBatch.set(doc(db, 'appointments', bypassReference), { ...booking, reference: bypassReference, dateKey: legacyClosedDate, slot: '10:00 AM' });
    bypassBatch.set(doc(db, 'slots', `${ids.branches.one}_${legacyClosedDate}_1000`), {
      branchId: ids.branches.one, dateKey: legacyClosedDate, slotKey: '1000', slot: '10:00 AM', reference: bypassReference,
    });
    bypassBatch.set(doc(db, 'slots', `${ids.branches.one}__${legacyClosedDate}`), {
      branchId: ids.branches.one, dateKey: legacyClosedDate, schemaVersion: 2,
      reservations: { 'legacy__1000': bypassReference }, blockedIntervals: {}, isClosed: false, closedReason: null,
      lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: bypassReference },
    });
    await expectDenied('Modified client cannot bypass legacy closedDates with an open ledger', () => bypassBatch.commit());

    await signOut(auth);
    await as(emails.admin, async () => {
      const indexBatch = writeBatch(db);
      indexBatch.update(doc(db, 'schedules', ids.branches.one), {
        legacyClosedDateKeys: { [legacyClosedDate]: 'Legacy closure fixture' },
      });
      indexBatch.set(doc(db, 'slots', `${ids.branches.one}__${legacyClosedDate}`), {
        branchId: ids.branches.one, dateKey: legacyClosedDate, schemaVersion: 2,
        reservations: {}, blockedIntervals: {}, isClosed: true,
        closedReason: 'Legacy closure fixture', lastMutation: null,
      });
      await expectAllowed('Admin can index an old closure with a closed ledger', () => indexBatch.commit());
    });

    await as(emails.patient, async () => {
      const indexedBypass = writeBatch(db);
      indexedBypass.set(doc(db, 'appointments', bypassReference), { ...booking, reference: bypassReference, dateKey: legacyClosedDate, slot: '10:00 AM' });
      indexedBypass.set(doc(db, 'slots', `${ids.branches.one}_${legacyClosedDate}_1000`), {
        branchId: ids.branches.one, dateKey: legacyClosedDate, slotKey: '1000', slot: '10:00 AM', reference: bypassReference,
      });
      indexedBypass.update(doc(db, 'slots', `${ids.branches.one}__${legacyClosedDate}`), {
        reservations: { 'legacy__1000': bypassReference }, isClosed: false, closedReason: null,
        lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: bypassReference },
      });
      await expectDenied('Patient cannot bypass an indexed closure with an open after-state ledger', () => indexedBypass.commit());
    });

    await signOut(auth);
    await as(emails.admin, async () => {
      const reopenBatch = writeBatch(db);
      reopenBatch.update(doc(db, 'schedules', ids.branches.one), { legacyClosedDateKeys: {} });
      reopenBatch.update(doc(db, 'slots', `${ids.branches.one}__${legacyClosedDate}`), {
        isClosed: false, closedReason: null, lastMutation: null,
      });
      await expectAllowed('Admin can reopen a legacy closure atomically without deleting its history', () => reopenBatch.commit());
    });

    await as(emails.patient, async () => {
      const reopenedBooking = writeBatch(db);
      reopenedBooking.set(doc(db, 'appointments', bypassReference), { ...booking, reference: bypassReference, dateKey: legacyClosedDate, slot: '10:00 AM' });
      reopenedBooking.set(doc(db, 'slots', `${ids.branches.one}_${legacyClosedDate}_1000`), {
        branchId: ids.branches.one, dateKey: legacyClosedDate, slotKey: '1000', slot: '10:00 AM', reference: bypassReference,
      });
      reopenedBooking.update(doc(db, 'slots', `${ids.branches.one}__${legacyClosedDate}`), {
        reservations: { 'legacy__1000': bypassReference },
        lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: bypassReference },
      });
      await expectAllowed('Explicitly reopened legacy date is bookable while original history remains', () => reopenedBooking.commit());
    });
    await signInWithEmailAndPassword(auth, emails.patient, password);

    for (const [dateKey, isClosed, blockedIntervals] of [
      [legacyBlockedDate, false, {}],
      [legacyClosedDate, true, {}],
    ]) {
      const legacyExceptionBatch = writeBatch(db);
      const exceptionReference = `rule-test-${nonce}-${dateKey}`;
      const exceptionLedgerId = `${ids.branches.one}__${dateKey}`;
      const exceptionSlotId = `${ids.branches.one}_${dateKey}_1000`;
      legacyExceptionBatch.set(doc(db, 'appointments', exceptionReference), { ...booking, reference: exceptionReference, dateKey, slot: '10:00 AM' });
      legacyExceptionBatch.set(doc(db, 'slots', exceptionSlotId), {
        branchId: ids.branches.one, dateKey, slotKey: '1000', slot: '10:00 AM', reference: exceptionReference,
      });
      legacyExceptionBatch.set(doc(db, 'slots', exceptionLedgerId), {
        branchId: ids.branches.one, dateKey, schemaVersion: 2,
        reservations: { 'legacy__1000': exceptionReference }, blockedIntervals,
        isClosed, closedReason: isClosed ? 'Legacy closure fixture' : null,
        lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: exceptionReference },
      });
      await expectDenied(isClosed
        ? 'Legacy closedDates deny patient booking when reflected in the ledger'
        : 'Legacy blockedSlots deny patient booking', () => legacyExceptionBatch.commit());
    }
    await adminDb.collection('schedules').doc(ids.branches.one).update({ blockedSlots: [], closedDates: [], legacyClosedDateKeys: {} });

    const crossDateReference = `rule-test-${nonce}-cross-date`;
    const crossDateSlotId = `${ids.branches.one}_2099-04-17_1000`;
    const crossDateLedgerId = `${ids.branches.one}__2099-04-17`;
    const crossDateBooking = {
      ...booking,
      reference: crossDateReference,
      dateKey: '2099-04-17',
    };
    const crossDateBookingBatch = writeBatch(db);
    crossDateBookingBatch.set(doc(db, 'appointments', crossDateReference), crossDateBooking);
    crossDateBookingBatch.set(doc(db, 'slots', crossDateSlotId), {
      branchId: ids.branches.one, dateKey: '2099-04-17', slotKey: '1000', slot: '10:00', reference: crossDateReference,
    });
    crossDateBookingBatch.set(doc(db, 'slots', crossDateLedgerId), {
      branchId: ids.branches.one, dateKey: '2099-04-17', schemaVersion: 2,
      reservations: { 'legacy__1000': crossDateReference }, blockedIntervals: {}, isClosed: false, closedReason: null,
      lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: crossDateReference },
    });
    await expectAllowed('Patient can create a second reservation for cross-date reschedule coverage', () => crossDateBookingBatch.commit());

    const movedReference = `${crossDateReference}-moved`;
    const movedSlotId = `${ids.branches.one}_2099-04-18_1100`;
    const moved = {
      ...crossDateBooking,
      reference: movedReference,
      dateKey: '2099-04-18',
      slot: '11:00',
      slotKey: '1100',
      reservationIntervalKeys: ['legacy__1100'],
      rescheduleReason: 'Move to a different date',
      rescheduledFrom: crossDateReference,
    };
    const crossDateMove = writeBatch(db);
    crossDateMove.update(doc(db, 'appointments', crossDateReference), {
      status: 'Cancelled', updatedAt: serverTimestamp(),
    });
    crossDateMove.delete(doc(db, 'slots', crossDateSlotId));
    crossDateMove.set(doc(db, 'appointments', movedReference), moved);
    crossDateMove.set(doc(db, 'slots', movedSlotId), {
      branchId: ids.branches.one, dateKey: '2099-04-18', slotKey: '1100', slot: '11:00', reference: movedReference,
    });
    crossDateMove.update(doc(db, 'slots', crossDateLedgerId), {
      reservations: {}, lastMutation: { kind: 'release', key: 'legacy__1000', reference: crossDateReference },
    });
    crossDateMove.set(doc(db, 'slots', `${ids.branches.one}__2099-04-18`), {
      branchId: ids.branches.one, dateKey: '2099-04-18', schemaVersion: 2,
      reservations: { 'legacy__1100': movedReference }, blockedIntervals: {}, isClosed: false, closedReason: null,
      lastMutation: { kind: 'reserve', key: 'legacy__1100', reference: movedReference },
    });
    await expectAllowed('Patient can reschedule across date ledgers atomically', () => crossDateMove.commit());
  });

  await as(emails.admin, async () => {
    await expectAllowed('Admin can query Staff profiles only', async () => {
      const staffProfiles = await getDocs(query(collection(db, 'users'), where('role', '==', 'staff')));
      if (staffProfiles.empty || staffProfiles.docs.some(profile => profile.data().role !== 'staff')) {
        throw new Error('The Staff query returned no Staff profiles or included a non-Staff profile.');
      }
    });
    await expectDenied('Admin cannot broadly list all user profiles', () => getDocs(collection(db, 'users')));
    await expectAllowed('Admin can query Patient profiles only', async () => {
      const patientProfiles = await getDocs(query(collection(db, 'users'), where('role', '==', 'patient')));
      if (patientProfiles.empty || patientProfiles.docs.some(profile => profile.data().role !== 'patient')) {
        throw new Error('The Patient query returned no Patient profiles or included a non-Patient profile.');
      }
    });
    await expectAllowed('Admin can read an individual Staff profile', () => getDoc(doc(db, 'users', ids.users.staff)));
    await expectAllowed('Admin can read an individual Patient profile', () => getDoc(doc(db, 'users', ids.users.patient)));
    await expectDenied('Admin cannot read another Admin profile', () => getDoc(doc(db, 'users', ids.users.otherAdmin)));
    await expectDenied('Admin assignment branchId must equal its document ID', () => setDoc(doc(db, 'services', ids.services.active, 'branches', ids.branches.closed), {
      branchId: ids.branches.one, enabled: true, doctorIds: [], updatedAt: serverTimestamp(),
    }));
    await expectDenied('New Admin assignment branchId must equal its document ID', () => setDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.closed), {
      serviceId: ids.services.active, branchId: ids.branches.one, enabled: true, doctorIds: [], updatedAt: serverTimestamp(),
    }));
    const assignmentActivityId = `rule-test-${nonce}-service-assignment-event`;
    const assignmentBatch = writeBatch(db);
    assignmentBatch.update(doc(db, 'services', ids.services.active), {
      updatedAt: serverTimestamp(), lastActivityId: assignmentActivityId,
    });
    assignmentBatch.set(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.two), {
      serviceId: ids.services.active, branchId: ids.branches.two, serviceActive: true, enabled: true,
      doctorIds: [ids.doctors.two], updatedAt: serverTimestamp(), lastActivityId: assignmentActivityId,
    });
    assignmentBatch.set(doc(db, 'activityLogs', assignmentActivityId), {
      actorUid: ids.users.admin, actorName: 'Rules admin', actorRole: 'admin', action: 'service.branchAssignments.updated',
      targetType: 'service', targetId: ids.services.active, targetName: 'Rules Active Service',
      branchId: null, branchName: null, createdAt: serverTimestamp(),
    });
    await expectAllowed('Admin can atomically update service branch assignments with a matching activity record', () => assignmentBatch.commit());
    const budgetBranchIds = [ids.branches.one, ids.branches.two, ids.branches.closed,
      ...Array.from({ length: 3 }, (_, index) => `rule-test-${nonce}-budget-branch-${index + 1}`)];
    await Promise.all(budgetBranchIds.slice(3).map((branchId, index) => adminDb.collection('branches').doc(branchId).set({
      order: 10 + index, name: `Rules Budget Branch ${index + 1}`, address: 'Budget Street', phone: '09123456789', hours: '09:00-17:00', active: true,
    })));
    const serviceBudgetId = `rule-test-${nonce}-service-budget`;
    const serviceBudgetActivityId = `rule-test-${nonce}-service-budget-event`;
    const serviceBudgetBatch = writeBatch(db);
    serviceBudgetBatch.set(doc(db, 'services', serviceBudgetId), {
      name: 'Rules Six-Branch Service', description: '', durationMinutes: 30, requirements: '', active: true,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), lastActivityId: serviceBudgetActivityId,
    });
    budgetBranchIds.slice(0, 6).forEach(branchId => serviceBudgetBatch.set(doc(db, 'services', serviceBudgetId, 'branchAssignments', branchId), {
      serviceId: serviceBudgetId, branchId, serviceActive: true, enabled: true, doctorIds: [], updatedAt: serverTimestamp(), lastActivityId: serviceBudgetActivityId,
    }));
    serviceBudgetBatch.set(doc(db, 'activityLogs', serviceBudgetActivityId), {
      actorUid: ids.users.admin, actorName: 'Rules admin', actorRole: 'admin', action: 'service.created',
      targetType: 'service', targetId: serviceBudgetId, targetName: 'Rules Six-Branch Service',
      branchId: null, branchName: null, createdAt: serverTimestamp(),
    });
    await expectAllowed('Admin can atomically create a service with six branch assignments within the Rules access-call budget', () => serviceBudgetBatch.commit());
    await expectDenied('Admin assignment active marker must match the service after-state', () => setDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.closed), {
      serviceId: ids.services.active, branchId: ids.branches.closed, serviceActive: false, enabled: true, doctorIds: [], updatedAt: serverTimestamp(),
    }));
    await expectDenied('Admin cannot mismatch the assignment service ID', () => setDoc(doc(db, 'services', ids.services.active, 'branchAssignments', ids.branches.closed), {
      serviceId: ids.services.inactive, branchId: ids.branches.closed, enabled: true, doctorIds: [], updatedAt: serverTimestamp(),
    }));
    const validAdminAvailability = { monday: null, tuesday: { start: '10:00', end: '16:00' }, wednesday: null, thursday: null, friday: null, saturday: null, sunday: null };
    const emptyAdminAvailability = { monday: null, tuesday: null, wednesday: null, thursday: null, friday: null, saturday: null, sunday: null };
    const auditDoctorAvailability = async (changes, label) => {
      const eventId = `rule-test-${nonce}-doctor-availability-${randomUUID()}`;
      const batch = writeBatch(db);
      batch.update(doc(db, 'doctors', ids.doctors.two), { ...changes, lastActivityId: eventId });
      batch.set(doc(db, 'activityLogs', eventId), {
        actorUid: ids.users.admin, actorName: 'Rules admin', actorRole: 'admin', action: 'doctor.updated',
        targetType: 'doctor', targetId: ids.doctors.two, targetName: 'Rules Doctor Two',
        branchId: ids.branches.two, branchName: 'Rules Branch Two', createdAt: serverTimestamp(),
      });
      await expectAllowed(label, () => batch.commit());
    };
    await auditDoctorAvailability({ availabilityWindows: emptyAdminAvailability }, 'Admin can initialize empty structured doctor availability across branches with activity');
    await auditDoctorAvailability({ availabilityWindows: validAdminAvailability }, 'Admin can set a valid weekday window across branches with activity');
    await expectDenied('Admin doctor update rejects an invalid weekday window', () => updateDoc(doc(db, 'doctors', ids.doctors.two), new FieldPath('availabilityWindows', 'tuesday'), { start: '17:00', end: '16:00' }));
    const newStaff = {
      name: 'Created Rules Staff',
      email: `created-${nonce}@example.invalid`,
      phone: '09123456789',
      role: 'staff',
      branchId: ids.branches.one,
      active: false,
      provisioningId: randomUUID(),
      provisioningStatus: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await expectDenied('Admin cannot create a Staff profile assigned to an inactive branch', () => setDoc(doc(db, 'users', ids.users.forgedAdmin), { ...newStaff, branchId: ids.branches.closed }));
    await expectDenied('Admin cannot create a browser profile with an Admin role', () => setDoc(doc(db, 'users', ids.users.forgedAdmin), { ...newStaff, role: 'admin' }));
    await expectDenied('Admin cannot create an already-active profile', () => setDoc(doc(db, 'users', ids.users.forgedAdmin), { ...newStaff, active: true, provisioningStatus: 'complete' }));
    const createdStaffRef = doc(db, 'users', ids.users.createdStaff);
    const staffBranchName = branchId => branchId === ids.branches.two ? 'Rules Branch Two'
      : branchId === ids.branches.closed ? 'Rules Closed Branch' : 'Rules Branch One';
    const auditedStaffChange = async (label, action, changes, targetName, branchId, create = false) => {
      const activityId = `rule-test-${nonce}-staff-${randomUUID()}`;
      const batch = writeBatch(db);
      if (create) batch.set(createdStaffRef, { ...changes, lastActivityId: activityId });
      else batch.update(createdStaffRef, { ...changes, updatedAt: serverTimestamp(), lastActivityId: activityId });
      batch.set(doc(db, 'activityLogs', activityId), {
        actorUid: ids.users.admin, actorName: 'Rules admin', actorRole: 'admin', action,
        targetType: 'staff', targetId: ids.users.createdStaff, targetName,
        branchId, branchName: staffBranchName(branchId), createdAt: serverTimestamp(),
      });
      return batch.commit();
    };
    await expectAllowed('Admin can atomically create an inactive pending Staff profile and activity', () => auditedStaffChange(
      'Admin can atomically create an inactive pending Staff profile and activity', 'staff.created', newStaff,
      newStaff.name, ids.branches.one, true));
    await expectDenied('Staff profile update without its activity record is denied', () => updateDoc(createdStaffRef, { name: 'Unlogged staff edit', updatedAt: serverTimestamp() }));
    await expectAllowed('Admin can atomically edit Staff profile fields', () => auditedStaffChange('profile', 'staff.profileUpdated',
      { name: 'Edited Rules Staff', phone: '' }, 'Edited Rules Staff', ids.branches.one));
    await expectAllowed('Admin can atomically transfer Staff to an active branch', () => auditedStaffChange('transfer', 'staff.branchTransferred',
      { branchId: ids.branches.two }, 'Edited Rules Staff', ids.branches.two));
    const inactiveBranchEvent = `rule-test-${nonce}-inactive-staff-transfer`;
    const inactiveBranchBatch = writeBatch(db);
    inactiveBranchBatch.update(createdStaffRef, { branchId: ids.branches.closed, updatedAt: serverTimestamp(), lastActivityId: inactiveBranchEvent });
    inactiveBranchBatch.set(doc(db, 'activityLogs', inactiveBranchEvent), {
      actorUid: ids.users.admin, actorName: 'Rules admin', actorRole: 'admin', action: 'staff.branchTransferred',
      targetType: 'staff', targetId: ids.users.createdStaff, targetName: 'Edited Rules Staff',
      branchId: ids.branches.closed, branchName: staffBranchName(ids.branches.closed), createdAt: serverTimestamp(),
    });
    await expectDenied('Admin cannot transfer Staff to an inactive branch', () => inactiveBranchBatch.commit());
    await expectAllowed('Admin can atomically activate a profile after Auth activation', () => auditedStaffChange('activate', 'staff.activated',
      { active: true, provisioningStatus: 'complete' }, 'Edited Rules Staff', ids.branches.two));
    await expectDenied('Admin cannot change a Staff role', () => updateDoc(doc(db, 'users', ids.users.createdStaff), { role: 'admin', updatedAt: serverTimestamp() }));
    await expectDenied('Admin cannot change a Staff provisioning marker', () => updateDoc(doc(db, 'users', ids.users.createdStaff), { provisioningId: randomUUID(), updatedAt: serverTimestamp() }));
    await expectAllowed('Admin can atomically deactivate the Firestore profile', () => auditedStaffChange('deactivate', 'staff.deactivated',
      { active: false }, 'Edited Rules Staff', ids.branches.two));
    await expectDenied('Admin cannot hard-delete a Staff profile', () => deleteDoc(doc(db, 'users', ids.users.createdStaff)));
    await expectAllowed('Admin can read appointments across multiple branches', async () => {
      const snapshot = await getDocs(collection(db, 'appointments'));
      const branchIds = new Set(snapshot.docs.map(item => item.data().branchId));
      if (!branchIds.has(ids.branches.one) || !branchIds.has(ids.branches.two)) {
        throw new Error('Admin appointment results did not include both test branches.');
      }
    });
    await expectAllowed('Admin can read slots across branches', () => getDoc(doc(db, 'slots', `${ids.branches.two}_2099-04-05_0900`)));
    await expectAllowed('Admin can read all branches including inactive', () => getDocs(collection(db, 'branches')));
    await expectDenied('Admin cannot approve an appointment', () => updateDoc(doc(db, 'appointments', ids.appointments.otherBranch), { status: 'Upcoming' }));
    await expectDenied('Admin cannot edit appointment details', () => updateDoc(doc(db, 'appointments', ids.appointments.otherBranch), { fullName: 'Changed by Admin' }));
    await expectDenied('Admin cannot reschedule an appointment', () => updateDoc(doc(db, 'appointments', ids.appointments.otherBranch), { dateKey: '2099-04-06', slot: '10:00' }));
    const adminCancelBatch = writeBatch(db);
    adminCancelBatch.update(doc(db, 'appointments', ids.appointments.otherBranch), { status: 'Cancelled' });
    adminCancelBatch.delete(doc(db, 'slots', `${ids.branches.two}_2099-04-05_0900`));
    await expectDenied('Admin cannot cancel an appointment or release its slot', () => adminCancelBatch.commit());
    const unchangedAppointment = await adminDb.doc(`appointments/${ids.appointments.otherBranch}`).get();
    const unchangedSlot = await adminDb.doc(`slots/${ids.branches.two}_2099-04-05_0900`).get();
    if (unchangedAppointment.data().status !== 'Requested' || unchangedSlot.data().reference !== ids.appointments.otherBranch) {
      throw new Error('Denied Admin cancellation changed the appointment or its slot.');
    }
    console.log('PASS Denied Admin cancellation preserves appointment and slot');
    const rejectDecision = writeBatch(db);
    rejectDecision.update(doc(db, 'appointments', ids.appointments.adminChange), {
      pendingChangeId: deleteField(), lastChangeId: ids.changes.adminPending, updatedAt: serverTimestamp(),
    });
    rejectDecision.update(doc(db, 'appointments', ids.appointments.adminChange, 'changes', ids.changes.adminPending), {
      status: 'rejected', decisionNote: 'Reviewed by Admin', decidedAt: serverTimestamp(),
    });
    await expectDenied('Admin cannot reject a patient change request', () => rejectDecision.commit());
    const unchangedParent = await adminDb.doc(`appointments/${ids.appointments.adminChange}`).get();
    const unchangedChange = await adminDb.doc(`appointments/${ids.appointments.adminChange}/changes/${ids.changes.adminPending}`).get();
    if (unchangedParent.data().pendingChangeId !== ids.changes.adminPending || unchangedChange.data().status !== 'pending') {
      throw new Error('Denied Admin change decision modified its appointment or request.');
    }
    console.log('PASS Denied Admin change decision preserves appointment and request');
    await expectAllowed('Admin cannot hard-delete appointment', async () => {
      try { await import('firebase/firestore').then(({ deleteDoc }) => deleteDoc(doc(db, 'appointments', ids.appointments.otherBranch))); }
      catch (error) {
        if (error.code === 'permission-denied') return;
        throw error;
      }
      throw new Error('Appointment hard delete unexpectedly succeeded.');
    });
    await expectAllowed('Admin can transfer existing Staff to branch two with an activity record', () =>
      commitAdminStaffUpdate(ids.users.staff, 'staff.branchTransferred', { branchId: ids.branches.two }));
  });

  await as(emails.staff, async () => {
    await expectDenied('Branch transfer immediately revokes reads from the old branch', () => getDoc(doc(db, 'branches', ids.branches.one)));
    await expectAllowed('Branch transfer immediately grants reads at the new branch', () => getDoc(doc(db, 'branches', ids.branches.two)));
    await expectDenied('Branch transfer immediately revokes old-branch appointment reads', () => getDoc(doc(db, 'appointments', ids.appointments.requested)));
    await expectAllowed('Branch transfer immediately permits new-branch appointment reads', () => getDoc(doc(db, 'appointments', ids.appointments.otherBranch)));
  });

  await as(emails.admin, async () => {
    await expectAllowed('Admin can deactivate existing Staff profile with an activity record', () =>
      commitAdminStaffUpdate(ids.users.staff, 'staff.deactivated', { active: false }));
  });

  await as(emails.staff, async () => {
    await expectDenied('Deactivation immediately revokes branch reads', () => getDoc(doc(db, 'branches', ids.branches.two)));
    await expectDenied('Deactivation immediately revokes appointment reads', () => getDoc(doc(db, 'appointments', ids.appointments.otherBranch)));
    await expectDenied('Deactivated Staff cannot fall through to public reads', () => getDoc(doc(db, 'branches', ids.branches.one)));
  });

  await as(emails.patient, async () => {
    await expectDenied('Patient cannot create a Staff profile', () => setDoc(doc(db, 'users', ids.users.forgedAdmin), {
      name: 'Forged Staff',
      email: `forged-${nonce}@example.invalid`,
      role: 'staff',
      branchId: ids.branches.one,
      active: false,
      provisioningId: randomUUID(),
      provisioningStatus: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });
}

async function testActivityLogRules() {
  const firstId = `rule-test-${nonce}-activity-branch-one`;
  const secondId = `rule-test-${nonce}-activity-branch-two`;
  const entry = (branchId, branchName) => ({
    actorUid: ids.users.admin,
    actorName: 'Rules admin',
    actorRole: 'admin',
    action: 'branch.updated',
    targetType: 'branch',
    targetId: branchId,
    targetName: branchName,
    branchId,
    branchName,
    createdAt: new Date(),
  });
  await Promise.all([
    adminDb.collection('activityLogs').doc(firstId).set(entry(ids.branches.one, 'Rules Branch One')),
    adminDb.collection('activityLogs').doc(secondId).set(entry(ids.branches.two, 'Rules Branch Two')),
  ]);

  await as(emails.admin, async () => {
    await expectAllowed('Admin can read activity records across branches', async () => {
      const snapshot = await getDocs(collection(db, 'activityLogs'));
      const branchIds = new Set(snapshot.docs.map(item => item.data().branchId));
      if (!branchIds.has(ids.branches.one) || !branchIds.has(ids.branches.two)) {
        throw new Error('Admin activity results did not include both test branches.');
      }
    });
    await expectDenied('Admin cannot create client-authored activity records', () => setDoc(doc(db, 'activityLogs', `rule-test-${nonce}-forged-activity`), entry(ids.branches.one, 'Forged activity')));
    await expectDenied('Admin cannot edit an activity record', () => updateDoc(doc(db, 'activityLogs', firstId), { action: 'branch.deleted' }));
    await expectDenied('Admin cannot delete an activity record', () => deleteDoc(doc(db, 'activityLogs', firstId)));

    const auditedBranchId = `rule-test-${nonce}-audited-branch`;
    const auditedBranchRef = doc(db, 'branches', auditedBranchId);
    const validEventId = `rule-test-${nonce}-valid-branch-event`;
    const validEventRef = doc(db, 'activityLogs', validEventId);
    const branchData = {
      order: 900,
      name: 'Audited Rules Branch',
      address: 'Rules Test Address',
      phone: '000-000-0000',
      hours: 'Schedule to be configured',
      active: true,
      lastActivityId: validEventId,
    };
    const validEvent = {
      actorUid: ids.users.admin,
      actorName: 'Rules admin',
      actorRole: 'admin',
      action: 'branch.created',
      targetType: 'branch',
      targetId: auditedBranchId,
      targetName: branchData.name,
      branchId: auditedBranchId,
      branchName: branchData.name,
      createdAt: serverTimestamp(),
    };
    const validBatch = writeBatch(db);
    validBatch.set(auditedBranchRef, branchData);
    validBatch.set(validEventRef, validEvent);
    await expectAllowed('Admin can atomically create a branch and its matching activity', () => validBatch.commit());
    if (!(await adminDb.doc(`branches/${auditedBranchId}`).get()).exists
      || !(await adminDb.doc(`activityLogs/${validEventId}`).get()).exists) {
      throw new Error('Atomic branch creation did not persist both the branch and activity record.');
    }

    const updateEventId = `rule-test-${nonce}-branch-update-event`;
    const updateBatch = writeBatch(db);
    updateBatch.set(auditedBranchRef, { ...branchData, address: 'Updated Rules Test Address', lastActivityId: updateEventId });
    updateBatch.set(doc(db, 'activityLogs', updateEventId), {
      ...validEvent,
      action: 'branch.updated',
      targetId: auditedBranchId,
      targetName: branchData.name,
      branchId: auditedBranchId,
      branchName: branchData.name,
    });
    await expectAllowed('Admin can atomically update a branch and record its activity', () => updateBatch.commit());

    await expectDenied('Branch updates without matching activity are denied', () => updateDoc(auditedBranchRef, { address: 'Unlogged update' }));
    if ((await adminDb.doc(`branches/${auditedBranchId}`).get()).data().address !== 'Updated Rules Test Address') {
      throw new Error('A branch update without a matching event changed the source record.');
    }

    const deleteEventId = `branch-deleted-${auditedBranchId}`;
    const deleteBatch = writeBatch(db);
    deleteBatch.delete(auditedBranchRef);
    deleteBatch.set(doc(db, 'activityLogs', deleteEventId), {
      ...validEvent,
      action: 'branch.deleted',
      targetId: auditedBranchId,
      targetName: branchData.name,
      branchId: auditedBranchId,
      branchName: branchData.name,
    });
    await expectAllowed('Admin can atomically delete a branch with its matching activity', () => deleteBatch.commit());
    if ((await adminDb.doc(`branches/${auditedBranchId}`).get()).exists
      || !(await adminDb.doc(`activityLogs/${deleteEventId}`).get()).exists) {
      throw new Error('Branch deletion and its activity record did not commit together.');
    }

    const missingEventBranch = `rule-test-${nonce}-missing-event-branch`;
    await expectDenied('Branch creation without its required activity is denied', () => setDoc(doc(db, 'branches', missingEventBranch), {
      ...branchData,
      name: 'Missing Event Branch',
      lastActivityId: `rule-test-${nonce}-missing-event`,
    }));
    if ((await adminDb.doc(`branches/${missingEventBranch}`).get()).exists) {
      throw new Error('Branch creation without an activity record was not atomic/denied.');
    }

    const forgedEventId = `rule-test-${nonce}-forged-actor-event`;
    const forgedBranchId = `rule-test-${nonce}-forged-actor-branch`;
    const forgedBatch = writeBatch(db);
    forgedBatch.set(doc(db, 'branches', forgedBranchId), { ...branchData, name: 'Forged Actor Branch', lastActivityId: forgedEventId });
    forgedBatch.set(doc(db, 'activityLogs', forgedEventId), {
      ...validEvent,
      actorUid: ids.users.patient,
      actorName: 'Rules Patient',
      actorRole: 'patient',
      targetId: forgedBranchId,
      targetName: 'Forged Actor Branch',
      branchId: forgedBranchId,
      branchName: 'Forged Actor Branch',
    });
    await expectDenied('An Admin cannot impersonate another activity actor', () => forgedBatch.commit());
    if ((await adminDb.doc(`branches/${forgedBranchId}`).get()).exists
      || (await adminDb.doc(`activityLogs/${forgedEventId}`).get()).exists) {
      throw new Error('A forged actor batch partially committed.');
    }

    const forgedRoleEventId = `rule-test-${nonce}-forged-role-event`;
    const forgedRoleBranchId = `rule-test-${nonce}-forged-role-branch`;
    const forgedRoleBatch = writeBatch(db);
    forgedRoleBatch.set(doc(db, 'branches', forgedRoleBranchId), { ...branchData, name: 'Forged Role Branch', lastActivityId: forgedRoleEventId });
    forgedRoleBatch.set(doc(db, 'activityLogs', forgedRoleEventId), {
      ...validEvent,
      actorRole: 'staff',
      targetId: forgedRoleBranchId,
      targetName: 'Forged Role Branch',
      branchId: forgedRoleBranchId,
      branchName: 'Forged Role Branch',
    });
    await expectDenied('An Admin cannot misstate the activity role', () => forgedRoleBatch.commit());
    if ((await adminDb.doc(`branches/${forgedRoleBranchId}`).get()).exists
      || (await adminDb.doc(`activityLogs/${forgedRoleEventId}`).get()).exists) {
      throw new Error('A forged role batch partially committed.');
    }

    const mismatchedEventId = `rule-test-${nonce}-mismatched-branch-event`;
    const mismatchedBranchId = `rule-test-${nonce}-mismatched-branch`;
    const mismatchBatch = writeBatch(db);
    mismatchBatch.set(doc(db, 'branches', mismatchedBranchId), { ...branchData, name: 'Mismatch Branch', lastActivityId: mismatchedEventId });
    mismatchBatch.set(doc(db, 'activityLogs', mismatchedEventId), {
      ...validEvent,
      targetId: ids.branches.two,
      targetName: 'Rules Branch Two',
      branchId: ids.branches.two,
      branchName: 'Rules Branch Two',
    });
    await expectDenied('An activity cannot describe a different branch operation', () => mismatchBatch.commit());
    if ((await adminDb.doc(`branches/${mismatchedBranchId}`).get()).exists
      || (await adminDb.doc(`activityLogs/${mismatchedEventId}`).get()).exists) {
      throw new Error('A branch/event mismatch batch partially committed.');
    }

    const logOnlyId = `rule-test-${nonce}-log-only`;
    await expectDenied('An activity cannot be created without its source branch operation', () => setDoc(doc(db, 'activityLogs', logOnlyId), {
      ...validEvent,
      targetId: ids.branches.one,
      targetName: 'Rules Branch One',
      branchId: ids.branches.one,
      branchName: 'Rules Branch One',
    }));

    const eventFor = (action, targetType, targetId, targetName, branchId = ids.branches.one, branchName = 'Rules Branch One') => ({
      actorUid: ids.users.admin, actorName: 'Rules admin', actorRole: 'admin', action,
      targetType, targetId, targetName, branchId, branchName, createdAt: serverTimestamp(),
    });
    const newDoctorId = `rule-test-${nonce}-audited-doctor`;
    const doctorCreateActivity = `rule-test-${nonce}-audited-doctor-create-event`;
    const newDoctorRef = doc(db, 'doctors', newDoctorId);
    const doctorBatch = writeBatch(db);
    doctorBatch.set(newDoctorRef, {
      name: 'Audited Doctor', specialty: 'Family Medicine', branchId: ids.branches.one,
      days: '', active: true, lastActivityId: doctorCreateActivity,
    });
    doctorBatch.set(doc(db, 'activityLogs', doctorCreateActivity), eventFor(
      'doctor.created', 'doctor', newDoctorId, 'Audited Doctor'));
    await expectAllowed('Admin can atomically create a doctor and its activity record', () => doctorBatch.commit());

    const missingDoctorId = `rule-test-${nonce}-unlogged-doctor`;
    await expectDenied('Doctor creation without an activity record is denied', () => setDoc(doc(db, 'doctors', missingDoctorId), {
      name: 'Unlogged Doctor', specialty: 'General', branchId: ids.branches.one,
      days: '', active: true, lastActivityId: `rule-test-${nonce}-missing-doctor-event`,
    }));
    if ((await adminDb.doc(`doctors/${missingDoctorId}`).get()).exists) {
      throw new Error('Unlogged doctor creation partially committed.');
    }

    const mismatchDoctorId = `rule-test-${nonce}-mismatch-doctor`;
    const mismatchDoctorEvent = `rule-test-${nonce}-mismatch-doctor-event`;
    const mismatchedDoctorBatch = writeBatch(db);
    mismatchedDoctorBatch.set(doc(db, 'doctors', mismatchDoctorId), {
      name: 'Mismatched Doctor', specialty: 'General', branchId: ids.branches.one,
      days: '', active: true, lastActivityId: mismatchDoctorEvent,
    });
    mismatchedDoctorBatch.set(doc(db, 'activityLogs', mismatchDoctorEvent), eventFor(
      'doctor.created', 'doctor', ids.doctors.one, 'Rules Doctor One'));
    await expectDenied('Doctor creation rejects a mismatched activity target', () => mismatchedDoctorBatch.commit());
    if ((await adminDb.doc(`doctors/${mismatchDoctorId}`).get()).exists
      || (await adminDb.doc(`activityLogs/${mismatchDoctorEvent}`).get()).exists) {
      throw new Error('Mismatched doctor/activity batch partially committed.');
    }

    const doctorDeactivateEvent = `rule-test-${nonce}-audited-doctor-deactivate-event`;
    const doctorDeactivateBatch = writeBatch(db);
    doctorDeactivateBatch.update(newDoctorRef, { active: false, lastActivityId: doctorDeactivateEvent });
    doctorDeactivateBatch.set(doc(db, 'activityLogs', doctorDeactivateEvent), eventFor(
      'doctor.deactivated', 'doctor', newDoctorId, 'Audited Doctor'));
    await expectAllowed('Admin can atomically deactivate a doctor with an exact activity event', () => doctorDeactivateBatch.commit());
    const forgedDoctorEvent = `rule-test-${nonce}-forged-doctor-event`;
    const forgedDoctorBatch = writeBatch(db);
    forgedDoctorBatch.update(newDoctorRef, { active: true, lastActivityId: forgedDoctorEvent });
    forgedDoctorBatch.set(doc(db, 'activityLogs', forgedDoctorEvent), {
      ...eventFor('doctor.activated', 'doctor', newDoctorId, 'Audited Doctor'),
      actorUid: ids.users.patient,
      actorName: 'Rules patient',
      actorRole: 'patient',
    });
    await expectDenied('Doctor activation cannot be logged with an impersonated actor or role', () => forgedDoctorBatch.commit());
    if ((await adminDb.doc(`doctors/${newDoctorId}`).get()).data().active !== false
      || (await adminDb.doc(`activityLogs/${forgedDoctorEvent}`).get()).exists) {
      throw new Error('Rejected doctor activity batch changed the doctor or wrote its event.');
    }

    const doctorActivateEvent = `rule-test-${nonce}-audited-doctor-activate-event`;
    const doctorActivateBatch = writeBatch(db);
    doctorActivateBatch.update(newDoctorRef, { active: true, lastActivityId: doctorActivateEvent });
    doctorActivateBatch.set(doc(db, 'activityLogs', doctorActivateEvent), eventFor(
      'doctor.activated', 'doctor', newDoctorId, 'Audited Doctor'));
    await expectAllowed('Admin can atomically activate a doctor with its activity event', () => doctorActivateBatch.commit());

    const doctorUpdateEvent = `rule-test-${nonce}-audited-doctor-update-event`;
    const doctorUpdateBatch = writeBatch(db);
    doctorUpdateBatch.update(newDoctorRef, { specialty: 'Internal Medicine', lastActivityId: doctorUpdateEvent });
    doctorUpdateBatch.set(doc(db, 'activityLogs', doctorUpdateEvent), eventFor(
      'doctor.updated', 'doctor', newDoctorId, 'Audited Doctor'));
    await expectAllowed('Admin can atomically update doctor details with its activity event', () => doctorUpdateBatch.commit());

    const doctorDeleteEvent = `doctor-deleted-${newDoctorId}`;
    const doctorDeleteBatch = writeBatch(db);
    doctorDeleteBatch.delete(newDoctorRef);
    doctorDeleteBatch.set(doc(db, 'activityLogs', doctorDeleteEvent), eventFor(
      'doctor.deleted', 'doctor', newDoctorId, 'Audited Doctor'));
    await expectAllowed('Admin can atomically delete a doctor with its activity event', () => doctorDeleteBatch.commit());
    if ((await adminDb.doc(`doctors/${newDoctorId}`).get()).exists
      || !(await adminDb.doc(`activityLogs/${doctorDeleteEvent}`).get()).exists) {
      throw new Error('Doctor deletion and its activity event did not commit atomically.');
    }

    const serviceId = `rule-test-${nonce}-audited-service`;
    const serviceEvent = `rule-test-${nonce}-audited-service-create-event`;
    const serviceBatch = writeBatch(db);
    serviceBatch.set(doc(db, 'services', serviceId), {
      name: 'Audited Service', description: 'Rules test', durationMinutes: 30, requirements: '',
      active: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), lastActivityId: serviceEvent,
    });
    serviceBatch.set(doc(db, 'services', serviceId, 'branchAssignments', ids.branches.one), {
      serviceId, branchId: ids.branches.one, serviceActive: true, enabled: true,
      doctorIds: [newDoctorId], updatedAt: serverTimestamp(), lastActivityId: serviceEvent,
    });
    serviceBatch.set(doc(db, 'activityLogs', serviceEvent), eventFor(
      'service.created', 'service', serviceId, 'Audited Service', null, null));
    await expectAllowed('Admin can atomically create a service, branch assignment, and event', () => serviceBatch.commit());

    const serviceUpdateEvent = `rule-test-${nonce}-audited-service-update-event`;
    const serviceUpdateBatch = writeBatch(db);
    serviceUpdateBatch.update(doc(db, 'services', serviceId), {
      updatedAt: serverTimestamp(), lastActivityId: serviceUpdateEvent,
    });
    serviceUpdateBatch.update(doc(db, 'services', serviceId, 'branchAssignments', ids.branches.one), {
      enabled: false, updatedAt: serverTimestamp(), lastActivityId: serviceUpdateEvent,
    });
    serviceUpdateBatch.set(doc(db, 'activityLogs', serviceUpdateEvent), eventFor(
      'service.branchAssignments.updated', 'service', serviceId, 'Audited Service', null, null));
    await expectAllowed('Admin can atomically update a branch assignment with its service activity event', () => serviceUpdateBatch.commit());

    for (const active of [false, true]) {
      const action = active ? 'service.activated' : 'service.deactivated';
      const activityId = `rule-test-${nonce}-audited-${action}-event`;
      const batch = writeBatch(db);
      batch.update(doc(db, 'services', serviceId), {
        active, updatedAt: serverTimestamp(), lastActivityId: activityId,
      });
      batch.update(doc(db, 'services', serviceId, 'branchAssignments', ids.branches.one), {
        serviceActive: active, updatedAt: serverTimestamp(), lastActivityId: activityId,
      });
      batch.set(doc(db, 'activityLogs', activityId), eventFor(
        action, 'service', serviceId, 'Audited Service', null, null));
      await expectAllowed(`Admin can atomically ${active ? 'activate' : 'deactivate'} a service with its activity event`, () => batch.commit());
    }

    await expectDenied('Service definition update without an activity record is denied', () => updateDoc(doc(db, 'services', serviceId), { name: 'Unlogged service edit', updatedAt: serverTimestamp() }));
    await expectDenied('An assignment cannot be changed without its parent service and event update', () => updateDoc(
      doc(db, 'services', serviceId, 'branchAssignments', ids.branches.one), { enabled: true, updatedAt: serverTimestamp() }));

    const scheduleEvent = `rule-test-${nonce}-audited-schedule-create-event`;
    const scheduleRef = doc(db, 'schedules', ids.branches.closed);
    const scheduleBatch = writeBatch(db);
    scheduleBatch.set(scheduleRef, {
      open: '09:00', close: '17:00', duration: 60,
      operatingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
      blockedSlots: [], closedDates: [], lastActivityId: scheduleEvent,
    });
    scheduleBatch.set(doc(db, 'activityLogs', scheduleEvent), eventFor(
      'schedule.updated', 'schedule', ids.branches.closed, 'Branch schedule', ids.branches.closed, 'Rules Closed Branch'));
    await expectAllowed('Admin can atomically create operating hours and days with an activity event', () => scheduleBatch.commit());

    const scheduleUpdateEvent = `rule-test-${nonce}-audited-schedule-update-event`;
    const scheduleUpdateBatch = writeBatch(db);
    scheduleUpdateBatch.update(scheduleRef, { open: '10:00', lastActivityId: scheduleUpdateEvent });
    scheduleUpdateBatch.set(doc(db, 'activityLogs', scheduleUpdateEvent), eventFor(
      'schedule.updated', 'schedule', ids.branches.closed, 'Branch schedule', ids.branches.closed, 'Rules Closed Branch'));
    await expectAllowed('Admin can atomically update branch operating hours with an activity event', () => scheduleUpdateBatch.commit());
    await expectDenied('Operating-hours changes without an activity event are denied', () => updateDoc(scheduleRef, { open: '08:00' }));
    const savedSchedule = (await adminDb.doc(`schedules/${ids.branches.closed}`).get()).data();
    if (savedSchedule.open !== '10:00') throw new Error('A rejected unlogged schedule update changed operating hours.');

    await as(emails.patient, async () => {
      await expectDenied('Patient cannot create an Admin-linked doctor activity', () => setDoc(doc(db, 'activityLogs', `rule-test-${nonce}-patient-doctor-log`), eventFor(
        'doctor.updated', 'doctor', ids.doctors.one, 'Rules Doctor One')));
    });
  });

  await as(emails.patient, async () => {
    await expectDenied('Patient cannot list activity records', () => getDocs(collection(db, 'activityLogs')));
    await expectDenied('Patient cannot read an activity record', () => getDoc(doc(db, 'activityLogs', firstId)));
    await expectDenied('Patient cannot create activity records', () => setDoc(doc(db, 'activityLogs', `rule-test-${nonce}-patient-event`), {
      ...entry(ids.branches.one, 'Rules Branch One'),
      actorUid: ids.users.patient,
      actorName: 'Rules Patient',
      actorRole: 'patient',
      createdAt: serverTimestamp(),
    }));
  });

  await as(emails.staff, async () => {
    await expectDenied('Staff cannot list activity records', () => getDocs(collection(db, 'activityLogs')));
    await expectDenied('Staff cannot read an activity record', () => getDoc(doc(db, 'activityLogs', firstId)));
    await expectDenied('Staff cannot create activity records', () => setDoc(doc(db, 'activityLogs', `rule-test-${nonce}-staff-event`), {
      ...entry(ids.branches.one, 'Rules Branch One'),
      actorUid: ids.users.staff,
      actorName: 'Rules Staff',
      actorRole: 'staff',
      createdAt: serverTimestamp(),
    }));
  });
}

async function testPatientDoctorLedgerBooking() {
  const doctorId = `rule-test-${nonce}-booking-doctor`;
  const secondDoctorId = `rule-test-${nonce}-booking-doctor-two`;
  const crossBranchDoctorId = `rule-test-${nonce}-booking-doctor-cross-branch`;
  const inactiveDoctorId = `rule-test-${nonce}-booking-doctor-inactive`;
  const noAvailabilityDoctorId = `rule-test-${nonce}-booking-doctor-no-availability`;
  const limitedAvailabilityDoctorId = `rule-test-${nonce}-booking-doctor-limited`;
  const branchHoursDoctorId = `rule-test-${nonce}-booking-doctor-wide-hours`;
  const serviceOneHour = `rule-test-${nonce}-booking-service-one`;
  const serviceTwoHour = `rule-test-${nonce}-booking-service-two`;
  const serviceLegacyBranch = `rule-test-${nonce}-booking-service-legacy-branch`;
  const serviceBranchTwoOnly = `rule-test-${nonce}-booking-service-branch-two-only`;
  const secondPatientUid = `rule-test-${nonce}-booking-patient-two`;
  const windows = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    .map(day => [day, { start: '09:00', end: '17:00' }]));
  const limitedWindows = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    .map(day => [day, { start: '09:00', end: '10:00' }]));
  const wideWindows = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    .map(day => [day, { start: '08:00', end: '20:00' }]));
  const noWindows = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    .map(day => [day, null]));
  await Promise.all([
    adminDb.doc(`doctors/${doctorId}`).set({ name: 'Booking Rules Doctor', specialty: 'General', branchId: ids.branches.one, days: '', active: true, availabilityWindows: windows }),
    adminDb.doc(`doctors/${secondDoctorId}`).set({ name: 'Booking Rules Doctor Two', specialty: 'General', branchId: ids.branches.one, days: '', active: true, availabilityWindows: windows }),
    adminDb.doc(`doctors/${crossBranchDoctorId}`).set({ name: 'Booking Rules Cross-Branch Doctor', specialty: 'General', branchId: ids.branches.two, days: '', active: true, availabilityWindows: windows }),
    adminDb.doc(`doctors/${inactiveDoctorId}`).set({ name: 'Booking Rules Inactive Doctor', specialty: 'General', branchId: ids.branches.one, days: '', active: false, availabilityWindows: windows }),
    adminDb.doc(`doctors/${noAvailabilityDoctorId}`).set({ name: 'Booking Rules Unconfigured Doctor', specialty: 'General', branchId: ids.branches.one, days: '', active: true, availabilityWindows: noWindows }),
    adminDb.doc(`doctors/${limitedAvailabilityDoctorId}`).set({ name: 'Booking Rules Limited Doctor', specialty: 'General', branchId: ids.branches.one, days: '', active: true, availabilityWindows: limitedWindows }),
    adminDb.doc(`doctors/${branchHoursDoctorId}`).set({ name: 'Booking Rules Wide-Hours Doctor', specialty: 'General', branchId: ids.branches.one, days: '', active: true, availabilityWindows: wideWindows }),
    adminDb.doc(`services/${serviceOneHour}`).set({ name: 'Booking One Hour', description: '', durationMinutes: 60, requirements: '', active: true, createdAt: new Date(), updatedAt: new Date() }),
    adminDb.doc(`services/${serviceTwoHour}`).set({ name: 'Booking Two Hours', description: '', durationMinutes: 120, requirements: '', active: true, createdAt: new Date(), updatedAt: new Date() }),
    adminDb.doc(`services/${serviceLegacyBranch}`).set({ name: 'Booking Legacy Branch', description: '', durationMinutes: 60, requirements: '', active: true, createdAt: new Date(), updatedAt: new Date() }),
    adminDb.doc(`services/${serviceBranchTwoOnly}`).set({ name: 'Booking Branch Two Only', description: '', durationMinutes: 60, requirements: '', active: true, createdAt: new Date(), updatedAt: new Date() }),
  ]);
  await Promise.all([serviceOneHour, serviceTwoHour].map(serviceId => adminDb.doc(`services/${serviceId}/branchAssignments/${ids.branches.one}`).set({
    serviceId, branchId: ids.branches.one, serviceActive: true, enabled: true, doctorIds: [], updatedAt: new Date()
  })));
  await adminDb.doc(`services/${serviceLegacyBranch}/branches/${ids.branches.one}`).set({
    branchId: ids.branches.one, enabled: true, doctorIds: [], updatedAt: new Date()
  });
  await adminDb.doc(`services/${serviceBranchTwoOnly}/branchAssignments/${ids.branches.two}`).set({
    serviceId: serviceBranchTwoOnly, branchId: ids.branches.two, serviceActive: true, enabled: true, doctorIds: [], updatedAt: new Date()
  });
  const secondPatientEmail = await createAccount(secondPatientUid, 'patient');

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [year, month, day] = today.split('-').map(Number);
  const targetDate = new Date(Date.UTC(year, month - 1, day + 1));
  const dateKey = `${targetDate.getUTCFullYear()}-${String(targetDate.getUTCMonth() + 1).padStart(2, '0')}-${String(targetDate.getUTCDate()).padStart(2, '0')}`;

  const serviceNames = {
    [serviceOneHour]: 'Booking One Hour',
    [serviceTwoHour]: 'Booking Two Hours',
    [serviceLegacyBranch]: 'Booking Legacy Branch',
    [serviceBranchTwoOnly]: 'Booking Branch Two Only',
  };
  const doctorNames = {
    [doctorId]: 'Booking Rules Doctor',
    [secondDoctorId]: 'Booking Rules Doctor Two',
    [crossBranchDoctorId]: 'Booking Rules Cross-Branch Doctor',
    [inactiveDoctorId]: 'Booking Rules Inactive Doctor',
    [noAvailabilityDoctorId]: 'Booking Rules Unconfigured Doctor',
    [limitedAvailabilityDoctorId]: 'Booking Rules Limited Doctor',
    [branchHoursDoctorId]: 'Booking Rules Wide-Hours Doctor',
  };
  const makeAppointment = (reference, serviceId, startHour, durationMinutes, selectedDoctorId = doctorId, uid = ids.users.patient, email = emails.patient, preference = 'specific', appointmentDateKey = dateKey, appointmentBranchId = ids.branches.one) => {
    const slotKey = `${String(startHour).padStart(2, '0')}00`;
    const hour12 = startHour % 12 || 12;
    const slot = `${String(hour12).padStart(2, '0')}:00 ${startHour >= 12 ? 'PM' : 'AM'}`;
    const intervalCount = durationMinutes <= 60 ? 1 : 2;
    const keys = Array.from({ length: intervalCount }, (_, index) => `${selectedDoctorId}__${String(startHour + index).padStart(2, '0')}00`);
    return {
      reference, uid, branchId: appointmentBranchId, branchName: appointmentBranchId === ids.branches.one ? 'Rules Branch One' : 'Rules Branch Two', branchAddress: 'One Street', branchPhone: '09123456789',
      dateKey: appointmentDateKey, slot, slotKey, startTime: `${String(startHour).padStart(2, '0')}:00`, startHour,
      appointmentDate: Timestamp.fromDate(new Date(`${appointmentDateKey}T00:00:00+08:00`)),
      appointmentAt: Timestamp.fromDate(new Date(`${appointmentDateKey}T${String(startHour).padStart(2, '0')}:00:00+08:00`)),
      fullName: 'Rules Patient', email, phone: '09123456789', reason: 'New booking rules test', status: 'Requested',
      serviceId, serviceName: serviceNames[serviceId], durationMinutes,
      doctorId: selectedDoctorId, doctorName: doctorNames[selectedDoctorId], doctorPreference: preference,
      preferredDoctorId: preference === 'specific' ? selectedDoctorId : null,
      reservationIntervalKeys: keys, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    };
  };
  const ledgerId = `${ids.branches.one}__${dateKey}`;
  const newLedger = (reservations, kind, reference, keys, ledgerDateKey = dateKey, ledgerBranchId = ids.branches.one) => ({
    branchId: ledgerBranchId, dateKey: ledgerDateKey, schemaVersion: 2, reservations, blockedIntervals: {}, isClosed: false, closedReason: null,
    lastMutation: { kind, key: keys[0], keys, reference }
  });
  const dateAtOffset = offset => {
    const date = new Date(`${dateKey}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  };
  const weekdayNameForDate = key => ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(`${key}T12:00:00Z`).getUTCDay()];
  const rejectAppointment = async (label, appointment) => {
    const batch = writeBatch(db);
    const reservations = Object.fromEntries(appointment.reservationIntervalKeys.map(key => [key, appointment.reference]));
    const appointmentLedgerId = `${appointment.branchId}__${appointment.dateKey}`;
    batch.set(doc(db, 'appointments', appointment.reference), appointment);
    batch.set(doc(db, 'slots', appointmentLedgerId), newLedger(reservations, 'reserve', appointment.reference, appointment.reservationIntervalKeys, appointment.dateKey, appointment.branchId));
    try {
      await batch.commit();
      throw new Error(`${label} unexpectedly succeeded.`);
    } catch (error) {
      if (error?.message?.includes('maximum of 1000 expressions')) {
        throw new Error(`${label} was denied by the Rules expression ceiling, not a completed policy assertion.`, { cause: error });
      }
      if (error?.code !== 'permission-denied') throw error;
    }
    const stored = await adminDb.doc(`appointments/${appointment.reference}`).get();
    if (stored.exists) throw new Error(`${label} wrote an appointment despite the expected denial.`);
  };

  const rejectNewLedgerBooking = async (label, appointment, exceptionState) => {
    const ledgerId = `${appointment.branchId}__${appointment.dateKey}`;
    const ledgerRef = doc(db, 'slots', ledgerId);
    const keys = appointment.reservationIntervalKeys;
    const reservations = Object.fromEntries(keys.map(key => [key, appointment.reference]));
    await adminDb.doc(`slots/${ledgerId}`).set({
      branchId: appointment.branchId, dateKey: appointment.dateKey, schemaVersion: 2,
      reservations: {}, blockedIntervals: {}, isClosed: false, closedReason: null, lastMutation: null,
      ...exceptionState,
    });
    const batch = writeBatch(db);
    batch.set(doc(db, 'appointments', appointment.reference), appointment);
    batch.update(ledgerRef, {
      reservations,
      lastMutation: { kind: 'reserve', key: keys[0], keys, reference: appointment.reference },
    });
    try {
      await batch.commit();
      throw new Error(`${label} unexpectedly succeeded.`);
    } catch (error) {
      if (error?.message?.includes('maximum of 1000 expressions')) {
        throw new Error(`${label} was denied by the Rules expression ceiling, not a completed policy assertion.`, { cause: error });
      }
      if (error?.code !== 'permission-denied') throw error;
    }
    const [storedAppointment, storedLedger] = await Promise.all([
      adminDb.doc(`appointments/${appointment.reference}`).get(),
      adminDb.doc(`slots/${ledgerId}`).get(),
    ]);
    if (storedAppointment.exists || Object.keys(storedLedger.data().reservations ?? {}).length !== 0) {
      throw new Error(`${label} left a partial appointment or reservation.`);
    }
  };
  await as(emails.patient, async () => {
    const blockedSecondIntervalDate = dateAtOffset(3);
    const blockedSecondIntervalBooking = makeAppointment(
      `rule-test-${nonce}-blocked-second-interval`, serviceTwoHour, 9, 120,
      doctorId, ids.users.patient, emails.patient, 'specific', blockedSecondIntervalDate
    );
    await rejectNewLedgerBooking('Doctor-specific ledger rejects a blocked second interval', blockedSecondIntervalBooking, {
      blockedIntervals: { [blockedSecondIntervalBooking.reservationIntervalKeys[1]]: true },
    });
    const closedLedgerDate = dateAtOffset(4);
    const closedLedgerBooking = makeAppointment(
      `rule-test-${nonce}-closed-doctor-ledger`, serviceOneHour, 9, 60,
      doctorId, ids.users.patient, emails.patient, 'specific', closedLedgerDate
    );
    await rejectNewLedgerBooking('Doctor-specific ledger rejects a temporary closure', closedLedgerBooking, {
      isClosed: true, closedReason: 'Temporary closure test',
    });

    const doctorBlockedDate = '2026-12-10';
    const doctorBlockedDateRef = adminDb.doc(`doctors/${doctorId}/branches/${ids.branches.one}/unavailableDates/${doctorBlockedDate}`);
    const existingReference = `rule-test-${nonce}-preserved-doctor-date-appointment`;
    const existingAppointment = makeAppointment(existingReference, serviceOneHour, 9, 60, doctorId,
      ids.users.patient, emails.patient, 'specific', doctorBlockedDate);
    existingAppointment.appointmentDate = AdminTimestamp.fromDate(new Date(`${doctorBlockedDate}T00:00:00+08:00`));
    existingAppointment.appointmentAt = AdminTimestamp.fromDate(new Date(`${doctorBlockedDate}T09:00:00+08:00`));
    existingAppointment.createdAt = new Date();
    existingAppointment.updatedAt = new Date();
    const doctorDateLedgerId = `${ids.branches.one}__${doctorBlockedDate}`;
    await Promise.all([
      adminDb.doc(`appointments/${existingReference}`).set(existingAppointment),
      adminDb.doc(`slots/${doctorDateLedgerId}`).set(newLedger(
        { [existingAppointment.reservationIntervalKeys[0]]: existingReference }, 'reserve', existingReference,
        existingAppointment.reservationIntervalKeys, doctorBlockedDate
      )),
      doctorBlockedDateRef.set({ branchId: ids.branches.one, dateKey: doctorBlockedDate, createdAt: new Date() }),
    ]);
    await expectAllowed('Patient can read the exact doctor/date exception used by booking availability', () => getDoc(
      doc(db, 'doctors', doctorId, 'branches', ids.branches.one, 'unavailableDates', doctorBlockedDate)
    ));
    const blockedDoctorBooking = makeAppointment(`rule-test-${nonce}-blocked-doctor-date-booking`, serviceOneHour, 10, 60,
      doctorId, ids.users.patient, emails.patient, 'specific', doctorBlockedDate);
    const blockedDoctorBatch = writeBatch(db);
    blockedDoctorBatch.set(doc(db, 'appointments', blockedDoctorBooking.reference), blockedDoctorBooking);
    blockedDoctorBatch.update(doc(db, 'slots', doctorDateLedgerId), newLedger({
      [existingAppointment.reservationIntervalKeys[0]]: existingReference,
      [blockedDoctorBooking.reservationIntervalKeys[0]]: blockedDoctorBooking.reference,
    }, 'reserve', blockedDoctorBooking.reference, blockedDoctorBooking.reservationIntervalKeys, doctorBlockedDate));
    await expectDenied('Rules reject booking the doctor on a specifically unavailable date', () => blockedDoctorBatch.commit());
    const preservedAfterBlock = await adminDb.doc(`appointments/${existingReference}`).get();
    const ledgerAfterBlock = (await adminDb.doc(`slots/${doctorDateLedgerId}`).get()).data();
    if (!preservedAfterBlock.exists || preservedAfterBlock.data().status !== 'Requested'
      || ledgerAfterBlock.reservations[existingAppointment.reservationIntervalKeys[0]] !== existingReference
      || (await adminDb.doc(`appointments/${blockedDoctorBooking.reference}`).get()).exists) {
      throw new Error('Blocking a doctor date changed an existing appointment or left a new booking behind.');
    }
    console.log('PASS A doctor date block denies new bookings while preserving existing appointments and reservations');

    const sameDoctorOtherDate = dateAtOffset(8);
    const sameDoctorOtherDateBooking = makeAppointment(`rule-test-${nonce}-same-doctor-other-date`, serviceOneHour, 10, 60,
      doctorId, ids.users.patient, emails.patient, 'specific', sameDoctorOtherDate);
    const sameDoctorOtherDateLedger = `${ids.branches.one}__${sameDoctorOtherDate}`;
    await adminDb.doc(`slots/${sameDoctorOtherDateLedger}`).set({
      branchId: ids.branches.one, dateKey: sameDoctorOtherDate, schemaVersion: 2,
      reservations: {}, blockedIntervals: {}, isClosed: false, closedReason: null, lastMutation: null,
    });
    const sameDoctorOtherDateBatch = writeBatch(db);
    sameDoctorOtherDateBatch.set(doc(db, 'appointments', sameDoctorOtherDateBooking.reference), sameDoctorOtherDateBooking);
    sameDoctorOtherDateBatch.update(doc(db, 'slots', sameDoctorOtherDateLedger), newLedger({
      [sameDoctorOtherDateBooking.reservationIntervalKeys[0]]: sameDoctorOtherDateBooking.reference,
    }, 'reserve', sameDoctorOtherDateBooking.reference, sameDoctorOtherDateBooking.reservationIntervalKeys, sameDoctorOtherDate));
    await expectAllowed('The same doctor remains bookable on another normally available date', () => sameDoctorOtherDateBatch.commit());

    const otherDoctorBooking = makeAppointment(`rule-test-${nonce}-other-doctor-on-blocked-date`, serviceOneHour, 10, 60,
      secondDoctorId, ids.users.patient, emails.patient, 'noPreference', doctorBlockedDate);
    const otherDoctorBatch = writeBatch(db);
    otherDoctorBatch.set(doc(db, 'appointments', otherDoctorBooking.reference), otherDoctorBooking);
    otherDoctorBatch.update(doc(db, 'slots', doctorDateLedgerId), newLedger({
      ...ledgerAfterBlock.reservations,
      [otherDoctorBooking.reservationIntervalKeys[0]]: otherDoctorBooking.reference,
    }, 'reserve', otherDoctorBooking.reference, otherDoctorBooking.reservationIntervalKeys, doctorBlockedDate));
    await expectAllowed('Another doctor remains bookable on the unavailable date', () => otherDoctorBatch.commit());

    const otherBranchBooking = makeAppointment(`rule-test-${nonce}-other-branch-on-blocked-date`, serviceBranchTwoOnly, 10, 60,
      crossBranchDoctorId, ids.users.patient, emails.patient, 'specific', doctorBlockedDate, ids.branches.two);
    const otherBranchBatch = writeBatch(db);
    otherBranchBatch.set(doc(db, 'appointments', otherBranchBooking.reference), otherBranchBooking);
    otherBranchBatch.set(doc(db, 'slots', `${ids.branches.two}__${doctorBlockedDate}`), newLedger(
      { [otherBranchBooking.reservationIntervalKeys[0]]: otherBranchBooking.reference }, 'reserve', otherBranchBooking.reference,
      otherBranchBooking.reservationIntervalKeys, doctorBlockedDate, ids.branches.two
    ));
    await expectAllowed('Another branch remains bookable on the doctor’s unavailable date', () => otherBranchBatch.commit());

    await doctorBlockedDateRef.delete();
    const restoredDoctorBooking = makeAppointment(`rule-test-${nonce}-doctor-after-date-restored`, serviceOneHour, 11, 60,
      doctorId, ids.users.patient, emails.patient, 'specific', doctorBlockedDate);
    const restoredLedger = (await getDoc(doc(db, 'slots', doctorDateLedgerId))).data();
    const restoredBatch = writeBatch(db);
    restoredBatch.set(doc(db, 'appointments', restoredDoctorBooking.reference), restoredDoctorBooking);
    restoredBatch.update(doc(db, 'slots', doctorDateLedgerId), newLedger({
      ...restoredLedger.reservations,
      [restoredDoctorBooking.reservationIntervalKeys[0]]: restoredDoctorBooking.reference,
    }, 'reserve', restoredDoctorBooking.reference, restoredDoctorBooking.reservationIntervalKeys, doctorBlockedDate));
    await expectAllowed('Removing the doctor date block restores normal weekly availability', () => restoredBatch.commit());
  });

  const secondClientApp = initializeClientApp({ apiKey: 'emulator-only-fake-key', authDomain: 'localhost', projectId }, `rules-test-second-patient-${randomUUID()}`);
  const secondAuth = getAuth(secondClientApp);
  const secondDb = getFirestore(secondClientApp);
  connectAuthEmulator(secondAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(secondDb, '127.0.0.1', 8080);
  const firstReference = `rule-test-${nonce}-new-one`;
  const first = makeAppointment(firstReference, serviceOneHour, 9, 60);
  const firstKey = first.reservationIntervalKeys[0];
  const secondReference = `rule-test-${nonce}-same-time-other-doctor`;
  const second = makeAppointment(secondReference, serviceOneHour, 9, 60, secondDoctorId, secondPatientUid, secondPatientEmail, 'noPreference');
  const secondKey = second.reservationIntervalKeys[0];
  const ledgerRefForRace = doc(db, 'slots', ledgerId);
  const bookTransaction = (clientDb, appointment) => runTransaction(clientDb, async transaction => {
    const transactionLedgerId = `${appointment.branchId}__${appointment.dateKey}`;
    const transactionLedgerRef = doc(clientDb, 'slots', transactionLedgerId);
    const snapshot = await transaction.get(transactionLedgerRef);
    const reservations = snapshot.exists() ? snapshot.data().reservations : {};
    const key = appointment.reservationIntervalKeys[0];
    if (key in reservations) throw new Error('The doctor interval was already reserved.');
    const nextReservations = { ...reservations, [key]: appointment.reference };
    transaction.set(doc(clientDb, 'appointments', appointment.reference), appointment);
    transaction.set(transactionLedgerRef, newLedger(nextReservations, 'reserve', appointment.reference, appointment.reservationIntervalKeys, appointment.dateKey, appointment.branchId));
  });
  await Promise.all([
    signInWithEmailAndPassword(auth, emails.patient, password),
    signInWithEmailAndPassword(secondAuth, secondPatientEmail, password),
  ]);
  try {
    const concurrentBookings = await Promise.allSettled([bookTransaction(db, first), bookTransaction(secondDb, second)]);
    if (concurrentBookings.some(result => result.status !== 'fulfilled')) {
      const failures = concurrentBookings
        .map((result, index) => result.status === 'rejected' ? `booking ${index + 1}: ${result.reason?.code ?? 'unknown'} ${result.reason?.message ?? result.reason}` : null)
        .filter(Boolean)
        .join('; ');
      throw new Error(`Different branch-assigned doctors could not reserve the same time concurrently. ${failures}`);
    }
    const bookedLedger = (await getDoc(ledgerRefForRace)).data();
    if (bookedLedger.reservations[firstKey] !== firstReference || bookedLedger.reservations[secondKey] !== secondReference) {
      throw new Error('Concurrent branch-roster bookings did not preserve both doctor reservations.');
    }
    console.log('PASS Patient can book an active branch-roster doctor when legacy doctorIds is empty');
    console.log('PASS Two patients can concurrently book different branch doctors at the same time');

    const secondTargetDate = new Date(Date.UTC(year, month - 1, day + 2));
    const sameDoctorDate = `${secondTargetDate.getUTCFullYear()}-${String(secondTargetDate.getUTCMonth() + 1).padStart(2, '0')}-${String(secondTargetDate.getUTCDate()).padStart(2, '0')}`;
    const sameDoctorLedgerId = `${ids.branches.one}__${sameDoctorDate}`;
    const sameDoctorAttempts = [
      makeAppointment(`rule-test-${nonce}-same-doctor-patient-one`, serviceOneHour, 10, 60, doctorId, ids.users.patient, emails.patient, 'specific', sameDoctorDate),
      makeAppointment(`rule-test-${nonce}-same-doctor-patient-two`, serviceOneHour, 10, 60, doctorId, secondPatientUid, secondPatientEmail, 'specific', sameDoctorDate),
    ];
    const sameDoctorResults = await Promise.allSettled([
      bookTransaction(db, sameDoctorAttempts[0]),
      bookTransaction(secondDb, sameDoctorAttempts[1]),
    ]);
    if (sameDoctorResults.filter(result => result.status === 'fulfilled').length !== 1) {
      const outcomes = sameDoctorResults.map((result, index) => result.status === 'fulfilled'
        ? `booking ${index + 1}: committed`
        : `booking ${index + 1}: ${result.reason?.code ?? 'unknown'} ${result.reason?.message ?? result.reason}`);
      throw new Error(`Expected exactly one patient to reserve the same doctor and time. ${outcomes.join('; ')}`);
    }
    const sameDoctorLedger = (await adminDb.doc(`slots/${sameDoctorLedgerId}`).get()).data();
    const winningSameDoctorReference = sameDoctorLedger.reservations[`${doctorId}__1000`];
    if (!sameDoctorAttempts.some(appointment => appointment.reference === winningSameDoctorReference)) {
      throw new Error('Same-doctor concurrent booking did not preserve the winning reservation.');
    }
    const losingSameDoctorReference = sameDoctorAttempts.find(appointment => appointment.reference !== winningSameDoctorReference).reference;
    if ((await adminDb.doc(`appointments/${losingSameDoctorReference}`).get()).exists) {
      throw new Error('The losing same-doctor booking wrote an appointment.');
    }
    console.log('PASS Two patients cannot concurrently reserve the same doctor and hour');

    const winningAppointment = sameDoctorAttempts.find(appointment => appointment.reference === winningSameDoctorReference);
    const losingAppointment = sameDoctorAttempts.find(appointment => appointment.reference !== winningSameDoctorReference);
    const overwriteBatch = writeBatch(secondDb);
    const occupiedKey = `${doctorId}__1000`;
    overwriteBatch.set(doc(secondDb, 'appointments', losingAppointment.reference), losingAppointment);
    overwriteBatch.set(doc(secondDb, 'slots', sameDoctorLedgerId), newLedger(
      { [occupiedKey]: losingAppointment.reference }, 'reserve', losingAppointment.reference,
      losingAppointment.reservationIntervalKeys, sameDoctorDate
    ));
    await expectDenied('Firestore Rules reject an atomic reservation overwrite', () => overwriteBatch.commit());
    const protectedLedger = (await adminDb.doc(`slots/${sameDoctorLedgerId}`).get()).data();
    if (protectedLedger.reservations[occupiedKey] !== winningAppointment.reference
      || (await adminDb.doc(`appointments/${losingAppointment.reference}`).get()).exists) {
      throw new Error('The rejected reservation overwrite changed the winning appointment or ledger.');
    }
    console.log('PASS A rejected competing write cannot overwrite the winning appointment reservation');
  } finally {
    await Promise.all([signOut(auth).catch(() => undefined), signOut(secondAuth).catch(() => undefined)]);
  }

  await as(emails.patient, async () => {
    const oneReference = firstReference;
    const oneKeys = first.reservationIntervalKeys;
    const oneLedger = (await getDoc(doc(db, 'slots', ledgerId))).data();
    const cancelOne = writeBatch(db);
    cancelOne.update(doc(db, 'appointments', oneReference), { status: 'Cancelled', updatedAt: serverTimestamp() });
    cancelOne.update(doc(db, 'slots', ledgerId), newLedger({ [secondKey]: secondReference }, 'release', oneReference, oneKeys));
    await expectAllowed('Patient cancellation atomically releases one doctor reservation', () => cancelOne.commit());
    if (oneLedger.reservations[oneKeys[0]] !== oneReference) throw new Error('The one-hour booking did not reserve its ledger key.');

    const cancelSecond = writeBatch(secondDb);
    cancelSecond.update(doc(secondDb, 'appointments', secondReference), { status: 'Cancelled', updatedAt: serverTimestamp() });
    cancelSecond.update(doc(secondDb, 'slots', ledgerId), newLedger({}, 'release', secondReference, [secondKey]));
    await signInWithEmailAndPassword(secondAuth, secondPatientEmail, password);
    try {
      await expectAllowed('No Preference booking keeps the selected branch doctor reservation', () => cancelSecond.commit());
    } finally {
      await signOut(secondAuth);
      await deleteApp(secondClientApp);
    }

    await rejectAppointment('Rules reject doctors assigned to a different branch', makeAppointment(`rule-test-${nonce}-cross-branch-doctor-booking`, serviceOneHour, 9, 60, crossBranchDoctorId));
    await rejectAppointment('Rules reject inactive branch doctors', makeAppointment(`rule-test-${nonce}-inactive-doctor-booking`, serviceOneHour, 9, 60, inactiveDoctorId));
    await rejectAppointment('Rules reject doctors without configured working availability', makeAppointment(`rule-test-${nonce}-no-window-doctor-booking`, serviceOneHour, 9, 60, noAvailabilityDoctorId));
    await rejectAppointment('Rules reject bookings outside the doctor working window', makeAppointment(`rule-test-${nonce}-outside-window-doctor-booking`, serviceOneHour, 10, 60, limitedAvailabilityDoctorId));
    await rejectAppointment('Rules reject services not assigned to the selected branch', makeAppointment(`rule-test-${nonce}-wrong-service-branch-booking`, serviceBranchTwoOnly, 9, 60));

    const legacyReference = `rule-test-${nonce}-legacy-assignment-booking`;
    const legacyBooking = makeAppointment(legacyReference, serviceLegacyBranch, 9, 60);
    const legacyKey = legacyBooking.reservationIntervalKeys[0];
    const legacyBatch = writeBatch(db);
    legacyBatch.set(doc(db, 'appointments', legacyReference), legacyBooking);
    legacyBatch.set(doc(db, 'slots', ledgerId), newLedger({ [legacyKey]: legacyReference }, 'reserve', legacyReference, [legacyKey]));
    await expectAllowed('Legacy service-to-branch assignment remains bookable with branch-roster eligibility', () => legacyBatch.commit());
    const cancelLegacy = writeBatch(db);
    cancelLegacy.update(doc(db, 'appointments', legacyReference), { status: 'Cancelled', updatedAt: serverTimestamp() });
    cancelLegacy.update(doc(db, 'slots', ledgerId), newLedger({}, 'release', legacyReference, [legacyKey]));
    await expectAllowed('Legacy-assignment booking cancellation still releases its doctor reservation', () => cancelLegacy.commit());

    const twoReference = `rule-test-${nonce}-new-two`;
    const two = makeAppointment(twoReference, serviceTwoHour, 11, 120);
    const twoKeys = two.reservationIntervalKeys;
    const twoBooking = writeBatch(db);
    twoBooking.set(doc(db, 'appointments', twoReference), two);
    twoBooking.set(doc(db, 'slots', ledgerId), newLedger({ [twoKeys[0]]: twoReference, [twoKeys[1]]: twoReference }, 'reserve', twoReference, twoKeys));
    await expectAllowed('Patient can atomically book two consecutive hourly reservations', () => twoBooking.commit());

    const overlapReference = `rule-test-${nonce}-new-overlap`;
    const overlap = makeAppointment(overlapReference, serviceOneHour, 12, 60);
    const conflict = writeBatch(db);
    conflict.set(doc(db, 'appointments', overlapReference), overlap);
    conflict.update(doc(db, 'slots', ledgerId), newLedger({ [twoKeys[0]]: twoReference, [twoKeys[1]]: twoReference, [overlap.reservationIntervalKeys[0]]: overlapReference }, 'reserve', overlapReference, overlap.reservationIntervalKeys));
    await expectDenied('Patient cannot overwrite a two-hour booking with an overlapping one-hour reservation', () => conflict.commit());

    const current = (await getDoc(doc(db, 'slots', ledgerId))).data();
    const cancelTwo = writeBatch(db);
    cancelTwo.update(doc(db, 'appointments', twoReference), { status: 'Cancelled', updatedAt: serverTimestamp() });
    cancelTwo.update(doc(db, 'slots', ledgerId), newLedger({}, 'release', twoReference, twoKeys));
    await expectAllowed('Patient cancellation atomically releases both doctor reservations', () => cancelTwo.commit());
    if (current.reservations[twoKeys[0]] !== twoReference || current.reservations[twoKeys[1]] !== twoReference) {
      throw new Error('The two-hour booking did not reserve both ledger keys.');
    }

    const moveReference = `rule-test-${nonce}-direct-move`;
    const moveFrom = makeAppointment(moveReference, serviceOneHour, 9, 60);
    const moveFromKey = moveFrom.reservationIntervalKeys[0];
    const moveBooking = writeBatch(db);
    moveBooking.set(doc(db, 'appointments', moveReference), moveFrom);
    moveBooking.set(doc(db, 'slots', ledgerId), newLedger({ [moveFromKey]: moveReference }, 'reserve', moveReference, moveFrom.reservationIntervalKeys));
    await expectAllowed('Patient can create an appointment for direct-reschedule verification', () => moveBooking.commit());

    const moveToKey = `${doctorId}__1400`;
    const moveChangeId = `rule-test-${nonce}-direct-move-change`;
    const moveBatch = writeBatch(db);
    moveBatch.update(doc(db, 'appointments', moveReference), {
      slot: '02:00 PM', slotKey: '1400', startTime: '14:00', startHour: 14,
      appointmentAt: Timestamp.fromDate(new Date(`${dateKey}T14:00:00+08:00`)),
      reservationIntervalKeys: [moveToKey], rescheduleReason: 'Schedule adjustment',
      lastChangeId: moveChangeId, updatedAt: serverTimestamp(),
    });
    moveBatch.set(doc(db, 'appointments', moveReference, 'changes', moveChangeId), {
      kind: 'directReschedule', status: 'completed', reason: 'Schedule adjustment',
      previousDateKey: dateKey, previousSlot: moveFrom.slot, previousDoctorId: doctorId,
      nextDateKey: dateKey, nextSlot: '02:00 PM', actualDoctorId: doctorId, createdAt: serverTimestamp(),
    });
    moveBatch.update(doc(db, 'slots', ledgerId), {
      ...newLedger({ [moveToKey]: moveReference }, 'move', moveReference, [moveToKey]),
      lastMutation: { kind: 'move', key: moveToKey, keys: [moveToKey], reference: moveReference,
        previousKey: moveFromKey, previousKeys: [moveFromKey] },
    });
    await expectAllowed('Patient can atomically reschedule and move a doctor reservation', () => moveBatch.commit());

    const directRescheduleBlock = adminDb.doc(`doctors/${doctorId}/branches/${ids.branches.one}/unavailableDates/${dateKey}`);
    await directRescheduleBlock.set({ branchId: ids.branches.one, dateKey, createdAt: new Date() });
    const blockedMoveKey = `${doctorId}__1500`;
    const blockedMoveChangeId = `rule-test-${nonce}-direct-move-blocked-date`;
    const blockedMoveBatch = writeBatch(db);
    blockedMoveBatch.update(doc(db, 'appointments', moveReference), {
      slot: '03:00 PM', slotKey: '1500', startTime: '15:00', startHour: 15,
      appointmentAt: Timestamp.fromDate(new Date(`${dateKey}T15:00:00+08:00`)),
      reservationIntervalKeys: [blockedMoveKey], rescheduleReason: 'Move into a doctor blackout',
      lastChangeId: blockedMoveChangeId, updatedAt: serverTimestamp(),
    });
    blockedMoveBatch.set(doc(db, 'appointments', moveReference, 'changes', blockedMoveChangeId), {
      kind: 'directReschedule', status: 'completed', reason: 'Move into a doctor blackout',
      previousDateKey: dateKey, previousSlot: '02:00 PM', previousDoctorId: doctorId,
      nextDateKey: dateKey, nextSlot: '03:00 PM', actualDoctorId: doctorId, createdAt: serverTimestamp(),
    });
    blockedMoveBatch.update(doc(db, 'slots', ledgerId), {
      ...newLedger({ [blockedMoveKey]: moveReference }, 'move', moveReference, [blockedMoveKey]),
      lastMutation: { kind: 'move', key: blockedMoveKey, keys: [blockedMoveKey], reference: moveReference,
        previousKey: moveToKey, previousKeys: [moveToKey] },
    });
    await expectDenied('A patient cannot directly reschedule into a doctor-unavailable date', () => blockedMoveBatch.commit());
    const [unchangedMove, unchangedMoveLedger, rejectedMoveChange] = await Promise.all([
      adminDb.doc(`appointments/${moveReference}`).get(),
      adminDb.doc(`slots/${ledgerId}`).get(),
      adminDb.doc(`appointments/${moveReference}/changes/${blockedMoveChangeId}`).get(),
    ]);
    if (unchangedMove.data().slot !== '02:00 PM'
      || unchangedMoveLedger.data().reservations[moveToKey] !== moveReference
      || blockedMoveKey in unchangedMoveLedger.data().reservations
      || rejectedMoveChange.exists) {
      throw new Error('A rejected doctor-unavailable reschedule changed the original appointment or reservation.');
    }
    await directRescheduleBlock.delete();
    console.log('PASS Patient direct rescheduling is denied on a blocked doctor date and leaves its original reservation intact');

    const requestReference = `rule-test-${nonce}-change-request`;
    const upcoming = makeAppointment(requestReference, serviceOneHour, 10, 60);
    const requestKeys = upcoming.reservationIntervalKeys;
    const requestBooking = writeBatch(db);
    requestBooking.set(doc(db, 'appointments', requestReference), upcoming);
    requestBooking.set(doc(db, 'slots', ledgerId), newLedger({ [moveToKey]: moveReference, [requestKeys[0]]: requestReference }, 'reserve', requestReference, requestKeys));
    await expectAllowed('Patient can create an eligible appointment for request-flow verification', () => requestBooking.commit());
    // Use the trusted Admin SDK only to prepare the existing Upcoming state
    // needed for testing a patient change request. A patient cannot approve
    // their own Requested appointment.
    await adminDb.doc(`appointments/${requestReference}`).update({ status: 'Upcoming' });
    const requestId = `rule-test-${nonce}-cancel-request`;
    const changeBatch = writeBatch(db);
    changeBatch.update(doc(db, 'appointments', requestReference), { pendingChangeId: requestId, updatedAt: serverTimestamp() });
    changeBatch.set(doc(db, 'appointments', requestReference, 'changes', requestId), {
      kind: 'cancellation', status: 'pending', branchId: ids.branches.one, reason: 'Schedule conflict', createdAt: serverTimestamp()
    });
    await expectAllowed('Patient can request cancellation without releasing the original reservation', () => changeBatch.commit());
    await assertNoPatientActivity(requestReference);
    const afterRequest = (await getDoc(doc(db, 'slots', ledgerId))).data();
    if (afterRequest.reservations[requestKeys[0]] !== requestReference) throw new Error('A pending cancellation request released the original reservation.');
    await expectAllowed('Patient can read its request history', () => getDocs(collection(db, 'appointments', requestReference, 'changes')));
  });

  const allWeekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const scheduleRef = doc(db, 'schedules', ids.branches.one);
  const scheduleBefore = (await adminDb.doc(`schedules/${ids.branches.one}`).get()).data();
  const onlyBookingWeekday = weekdayNameForDate(dateKey);
  await as(emails.admin, () => updateScheduleWithActivity(ids.branches.one, { operatingDays: [onlyBookingWeekday] }));
  const savedRegularSchedule = (await adminDb.doc(`schedules/${ids.branches.one}`).get()).data();
  if (savedRegularSchedule.duration !== scheduleBefore.duration
    || JSON.stringify(savedRegularSchedule.blockedSlots) !== JSON.stringify(scheduleBefore.blockedSlots)
    || JSON.stringify(savedRegularSchedule.closedDates) !== JSON.stringify(scheduleBefore.closedDates)) {
    throw new Error('Saving operating days changed existing schedule duration or exception data.');
  }
  await as(emails.admin, async () => {
    await expectDenied('Admin cannot save an invalid operating day', () => updateDoc(scheduleRef, { operatingDays: ['funday'] }));
    await expectDenied('Admin cannot save a schedule without operating days', () => updateDoc(scheduleRef, { operatingDays: [] }));
    await expectDenied('Admin cannot remove operating days from a configured schedule', () => updateDoc(scheduleRef, { operatingDays: deleteField() }));
    await expectDenied('Admin cannot create a new schedule without operating days', () => setDoc(doc(db, 'schedules', ids.branches.closed), {
      open: '09:00', close: '17:00', duration: 30, blockedSlots: [], closedDates: []
    }));
  });

  const bookingOnEnabledDay = makeAppointment(`rule-test-${nonce}-enabled-weekday-booking`, serviceOneHour, 15, 60);
  const bookingBeforeBranchOpen = makeAppointment(`rule-test-${nonce}-before-branch-open`, serviceOneHour, 8, 60, branchHoursDoctorId);
  const bookingPastBranchClose = makeAppointment(`rule-test-${nonce}-past-branch-close`, serviceTwoHour, 16, 120, branchHoursDoctorId);
  const bookingOnDisabledDay = makeAppointment(`rule-test-${nonce}-disabled-weekday-booking`, serviceOneHour, 15, 60,
    doctorId, ids.users.patient, emails.patient, 'specific', dateAtOffset(1));
  const branchTwoOnDisabledDay = makeAppointment(`rule-test-${nonce}-other-branch-weekday-booking`, serviceBranchTwoOnly, 15, 60,
    crossBranchDoctorId, ids.users.patient, emails.patient, 'specific', dateAtOffset(1), ids.branches.two);
  const closureDate = dateAtOffset(7);
  const bookingOnClosureDate = makeAppointment(`rule-test-${nonce}-temporary-closure-booking`, serviceOneHour, 15, 60,
    doctorId, ids.users.patient, emails.patient, 'specific', closureDate);
  const bookingAfterClosure = makeAppointment(`rule-test-${nonce}-after-temporary-closure-booking`, serviceOneHour, 15, 60,
    doctorId, ids.users.patient, emails.patient, 'specific', dateAtOffset(14));
  await adminDb.doc(`slots/${ids.branches.one}__${closureDate}`).set({
    branchId: ids.branches.one, dateKey: closureDate, schemaVersion: 2, reservations: {},
    blockedIntervals: {}, isClosed: true, closedReason: 'Temporary closure test', lastMutation: null,
  });

  await as(emails.patient, async () => {
    const book = async (label, appointment) => {
      const key = appointment.reservationIntervalKeys[0];
      const branchLedgerId = `${appointment.branchId}__${appointment.dateKey}`;
      const snapshot = await getDoc(doc(db, 'slots', branchLedgerId));
      const reservations = snapshot.exists() ? snapshot.data().reservations : {};
      const batch = writeBatch(db);
      batch.set(doc(db, 'appointments', appointment.reference), appointment);
      batch.set(doc(db, 'slots', branchLedgerId), newLedger({ ...reservations, [key]: appointment.reference }, 'reserve', appointment.reference,
        appointment.reservationIntervalKeys, appointment.dateKey, appointment.branchId));
      await expectAllowed(label, () => batch.commit());
    };
    await book('Patient can book on an enabled regular operating day', bookingOnEnabledDay);
    await rejectAppointment('Patient cannot book before branch opening time', bookingBeforeBranchOpen);
    await rejectAppointment('Patient cannot book a two-hour service beyond branch closing time', bookingPastBranchClose);
    await rejectAppointment('Patient cannot book on a disabled regular operating day', bookingOnDisabledDay);
    const closedDateBatch = writeBatch(db);
    closedDateBatch.set(doc(db, 'appointments', bookingOnClosureDate.reference), bookingOnClosureDate);
    closedDateBatch.update(doc(db, 'slots', `${ids.branches.one}__${closureDate}`), newLedger({
      [bookingOnClosureDate.reservationIntervalKeys[0]]: bookingOnClosureDate.reference
    }, 'reserve', bookingOnClosureDate.reference, bookingOnClosureDate.reservationIntervalKeys, closureDate));
    try {
      await closedDateBatch.commit();
      throw new Error('A temporary branch closure did not prevent booking.');
    } catch (error) {
      if (error?.message?.includes('maximum of 1000 expressions')) {
        throw new Error('Temporary closure was denied by the Rules expression ceiling, not a completed policy assertion.', { cause: error });
      }
      if (error?.code !== 'permission-denied') throw error;
    }
    if ((await adminDb.doc(`appointments/${bookingOnClosureDate.reference}`).get()).exists) {
      throw new Error('The rejected temporary-closure booking wrote an appointment.');
    }
    await book('Branch Two remains bookable when Branch One is closed that weekday', branchTwoOnDisabledDay);
    await book('Patient can book after a temporary closure ends', bookingAfterClosure);

    const release = async appointment => {
      const branchLedgerId = `${appointment.branchId}__${appointment.dateKey}`;
      const snapshot = await getDoc(doc(db, 'slots', branchLedgerId));
      const reservations = { ...snapshot.data().reservations };
      appointment.reservationIntervalKeys.forEach(key => { delete reservations[key]; });
      const batch = writeBatch(db);
      batch.update(doc(db, 'appointments', appointment.reference), { status: 'Cancelled', updatedAt: serverTimestamp() });
      batch.update(doc(db, 'slots', branchLedgerId), newLedger(reservations, 'release', appointment.reference,
        appointment.reservationIntervalKeys, appointment.dateKey, appointment.branchId));
      await batch.commit();
    };
    await release(bookingOnEnabledDay);
    await release(branchTwoOnDisabledDay);
    await release(bookingAfterClosure);
  });

  await adminDb.doc(`schedules/${ids.branches.one}`).update({ operatingDays: allWeekdays });

  const recurringSlotActivity = async (branchId, slotKey, unavailable, options = {}) => {
    const branch = (await adminDb.doc(`branches/${branchId}`).get()).data();
    const existing = Array.isArray(branch.unavailableSlots) ? branch.unavailableSlots : [];
    const next = unavailable
      ? [...new Set([...existing, slotKey])].sort()
      : existing.filter(key => key !== slotKey);
    const activityId = `rule-test-${nonce}-recurring-slot-${randomUUID()}`;
    const action = unavailable ? 'schedule.slotUnavailable' : 'schedule.slotAvailable';
    const batch = writeBatch(db);
    batch.update(doc(db, 'branches', branchId), {
      unavailableSlots: options.mismatched ? [...new Set([...next, '1100'])].sort() : next,
      lastActivityId: activityId,
    });
    if (!options.missingActivity) batch.set(doc(db, 'activityLogs', activityId), {
      actorUid: recurringStaffUid,
      actorName: 'Rules staff',
      actorRole: 'staff',
      action,
      targetType: 'schedule',
      targetId: options.mismatched ? '1000' : slotKey,
      targetName: `Recurring slot ${options.mismatched ? '1000' : slotKey}`,
      branchId,
      branchName: branch.name,
      createdAt: serverTimestamp(),
    });
    return batch.commit();
  };
  const recurringStaffUid = `rule-test-${nonce}-recurring-slot-staff`;
  const recurringStaffEmail = await createAccount(recurringStaffUid, 'staff', {
    branchId: ids.branches.one, active: true, provisioningStatus: 'complete',
  });
  await as(recurringStaffEmail, () => recurringSlotActivity(ids.branches.one, '1000', true));
  console.log('PASS Staff can atomically make an hourly time unavailable for its assigned branch');
  await as(recurringStaffEmail, () => expectDenied('Staff cannot change another branch recurring availability', () =>
    recurringSlotActivity(ids.branches.two, '1000', true)));
  await as(recurringStaffEmail, () => expectDenied('Recurring availability change without its activity record is denied', () =>
    recurringSlotActivity(ids.branches.one, '1100', true, { missingActivity: true })));
  await as(recurringStaffEmail, () => expectDenied('Mismatched recurring availability activity cannot authorize a different slot change', () =>
    recurringSlotActivity(ids.branches.one, '1100', true, { mismatched: true })));

  const recurringBlockedOneHour = makeAppointment(`rule-test-${nonce}-recurring-blocked-one-hour`, serviceOneHour, 10, 60);
  const recurringBlockedSecondHour = makeAppointment(`rule-test-${nonce}-recurring-blocked-second-hour`, serviceTwoHour, 9, 120);
  const recurringBlockedOtherDate = makeAppointment(`rule-test-${nonce}-recurring-blocked-other-date`, serviceOneHour, 10, 60,
    doctorId, ids.users.patient, emails.patient, 'specific', dateAtOffset(3));
  await as(emails.patient, async () => {
    await rejectNewLedgerBooking('Patient cannot book a branch-wide unavailable hourly start', recurringBlockedOneHour, {});
    await rejectNewLedgerBooking('Two-hour booking cannot overlap a branch-wide unavailable second interval', recurringBlockedSecondHour, {});
    await rejectNewLedgerBooking('Recurring unavailable time also applies on another branch date', recurringBlockedOtherDate, {});

    const sourceReference = `rule-test-${nonce}-recurring-slot-reschedule-source`;
    const sourceAppointment = makeAppointment(sourceReference, serviceOneHour, 9, 60);
    const sourceKey = sourceAppointment.reservationIntervalKeys[0];
    const targetKey = `${doctorId}__1000`;
    const sourceLedgerRef = doc(db, 'slots', `${ids.branches.one}__${dateKey}`);
    const sourceBatch = writeBatch(db);
    sourceBatch.set(doc(db, 'appointments', sourceReference), sourceAppointment);
    sourceBatch.set(sourceLedgerRef, newLedger({ [sourceKey]: sourceReference }, 'reserve', sourceReference,
      sourceAppointment.reservationIntervalKeys, dateKey));
    await expectAllowed('Patient can create an appointment before testing a recurring-slot reschedule', () => sourceBatch.commit());
    const moveId = `rule-test-${nonce}-recurring-slot-reschedule-request`;
    const moveBatch = writeBatch(db);
    moveBatch.update(doc(db, 'appointments', sourceReference), {
      slot: '10:00 AM', slotKey: '1000', startTime: '10:00', startHour: 10,
      appointmentAt: Timestamp.fromDate(new Date(`${dateKey}T10:00:00+08:00`)),
      reservationIntervalKeys: [targetKey], rescheduleReason: 'Recurring branch time is unavailable',
      lastChangeId: moveId, updatedAt: serverTimestamp(),
    });
    moveBatch.set(doc(db, 'appointments', sourceReference, 'changes', moveId), {
      kind: 'directReschedule', status: 'completed', reason: 'Recurring branch time is unavailable',
      previousDateKey: dateKey, previousSlot: sourceAppointment.slot, previousDoctorId: doctorId,
      nextDateKey: dateKey, nextSlot: '10:00 AM', actualDoctorId: doctorId, createdAt: serverTimestamp(),
    });
    moveBatch.update(sourceLedgerRef, {
      ...newLedger({ [targetKey]: sourceReference }, 'move', sourceReference, [targetKey], dateKey),
      lastMutation: { kind: 'move', key: targetKey, keys: [targetKey], reference: sourceReference,
        previousKey: sourceKey, previousKeys: [sourceKey] },
    });
    await expectDenied('Patient cannot reschedule into a branch-wide unavailable time', () => moveBatch.commit());
    const [savedAppointment, savedLedger] = await Promise.all([
      adminDb.doc(`appointments/${sourceReference}`).get(), adminDb.doc(`slots/${sourceLedgerRef.id}`).get(),
    ]);
    if (savedAppointment.data().slotKey !== '0900' || savedLedger.data().reservations[sourceKey] !== sourceReference
      || targetKey in savedLedger.data().reservations) {
      throw new Error('Rejected recurring-slot reschedule changed the appointment or its original reservation.');
    }
    console.log('PASS Patient rescheduling into a branch-wide unavailable time is rejected atomically');

    const otherBranchBooking = makeAppointment(`rule-test-${nonce}-other-branch-recurring-slot`, serviceBranchTwoOnly, 10, 60,
      crossBranchDoctorId, ids.users.patient, emails.patient, 'specific', dateKey, ids.branches.two);
    const otherBranchLedgerId = `${ids.branches.two}__${dateKey}`;
    const otherBranchBatch = writeBatch(db);
    otherBranchBatch.set(doc(db, 'appointments', otherBranchBooking.reference), otherBranchBooking);
    otherBranchBatch.set(doc(db, 'slots', otherBranchLedgerId), newLedger(
      Object.fromEntries(otherBranchBooking.reservationIntervalKeys.map(key => [key, otherBranchBooking.reference])),
      'reserve', otherBranchBooking.reference, otherBranchBooking.reservationIntervalKeys, dateKey, ids.branches.two));
    await expectAllowed('Recurring unavailable time at Branch One does not affect Branch Two', () => otherBranchBatch.commit());
  });
  await as(recurringStaffEmail, () => recurringSlotActivity(ids.branches.one, '1000', false));
  console.log('PASS Staff can restore the recurring hourly time and branch-specific booking restriction is isolated');
}

async function testStaffPatientChangeDecisions() {
  const doctorId = `rule-test-${nonce}-staff-decision-doctor`;
  const serviceId = `rule-test-${nonce}-staff-decision-service`;
  const decisionStaffUid = `rule-test-${nonce}-decision-staff`;
  const decisionStaffEmail = await createAccount(decisionStaffUid, 'staff', {
    branchId: ids.branches.one, active: true, provisioningStatus: 'complete',
  });
  const allDays = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    .map(day => [day, { start: '09:00', end: '17:00' }]));
  await Promise.all([
    adminDb.doc(`doctors/${doctorId}`).set({ name: 'Staff Decision Doctor', specialty: 'General', branchId: ids.branches.one, days: '', active: true, availabilityWindows: allDays }),
    adminDb.doc(`services/${serviceId}`).set({ name: 'Staff Decision Service', description: '', durationMinutes: 120, requirements: '', active: true, createdAt: new Date(), updatedAt: new Date() }),
    adminDb.doc(`services/${serviceId}/branchAssignments/${ids.branches.one}`).set({ serviceId, branchId: ids.branches.one, serviceActive: true, enabled: true, doctorIds: [], updatedAt: new Date() }),
  ]);

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [year, month, day] = today.split('-').map(Number);
  const dateAt = (offset) => {
    const date = new Date(Date.UTC(year, month - 1, day + offset));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  };
  const dayOne = dateAt(8);
  const dayTwo = dateAt(9);
  const dayThree = dateAt(10);
  const slotFor = hour => `${String(hour % 12 || 12).padStart(2, '0')}:00 ${hour >= 12 ? 'PM' : 'AM'}`;
  const keysFor = hour => [`${doctorId}__${String(hour).padStart(2, '0')}00`, `${doctorId}__${String(hour + 1).padStart(2, '0')}00`];
  const makeAppointment = (reference, dateKey, startHour, status, changeId) => ({
    reference, uid: ids.users.patient, branchId: ids.branches.one, branchName: 'Rules Branch One', branchAddress: 'One Street', branchPhone: '09123456789',
    dateKey, slot: slotFor(startHour), slotKey: `${String(startHour).padStart(2, '0')}00`, startTime: `${String(startHour).padStart(2, '0')}:00`, startHour,
    appointmentDate: AdminTimestamp.fromDate(new Date(`${dateKey}T00:00:00+08:00`)),
    appointmentAt: AdminTimestamp.fromDate(new Date(`${dateKey}T${String(startHour).padStart(2, '0')}:00:00+08:00`)),
    fullName: 'Change Request Patient', email: emails.patient, phone: '09123456789', reason: 'Rules request test', status,
    serviceId, serviceName: 'Staff Decision Service', durationMinutes: 120, doctorId, doctorName: 'Staff Decision Doctor',
    doctorPreference: 'noPreference', preferredDoctorId: null, reservationIntervalKeys: keysFor(startHour), createdAt: new Date(), updatedAt: new Date(),
    ...(changeId ? { pendingChangeId: changeId } : {}),
  });
  const makeLedger = (dateKey, reservations, mutation = null) => ({
    branchId: ids.branches.one, dateKey, schemaVersion: 2, reservations, blockedIntervals: {}, isClosed: false, closedReason: null, lastMutation: mutation,
  });

  // Cancellation: appointment, request decision, and both interval releases
  // must commit together. A failure would leave all three unchanged.
  const cancelRef = `rule-test-${nonce}-staff-cancel-approval`;
  const cancelId = `rule-test-${nonce}-staff-cancel-request`;
  const cancelKeys = keysFor(9);
  await Promise.all([
    adminDb.doc(`appointments/${cancelRef}`).set(makeAppointment(cancelRef, dayOne, 9, 'Upcoming', cancelId)),
    adminDb.doc(`appointments/${cancelRef}/changes/${cancelId}`).set({ kind: 'cancellation', status: 'pending', branchId: ids.branches.one, reason: 'Patient reason', createdAt: new Date() }),
    adminDb.doc(`slots/${ids.branches.one}__${dayOne}`).set(makeLedger(dayOne, { [cancelKeys[0]]: cancelRef, [cancelKeys[1]]: cancelRef })),
  ]);
  await as(decisionStaffEmail, async () => runTransaction(db, async transaction => {
    const appointmentRef = doc(db, 'appointments', cancelRef);
    const changeRef = doc(db, 'appointments', cancelRef, 'changes', cancelId);
    const ledgerRef = doc(db, 'slots', `${ids.branches.one}__${dayOne}`);
    const [appointment, change, ledger] = await Promise.all([transaction.get(appointmentRef), transaction.get(changeRef), transaction.get(ledgerRef)]);
    if (!appointment.exists() || !change.exists() || !ledger.exists()) throw new Error('Cancellation decision fixture is incomplete.');
    const activityId = `${cancelRef}-staff-cancel-event`;
    transaction.update(appointmentRef, { status: 'Cancelled', pendingChangeId: deleteField(), lastChangeId: cancelId, lastActivityId: activityId, updatedAt: serverTimestamp() });
    transaction.update(changeRef, { status: 'approved', decisionNote: 'Approved in Emulator', decidedAt: serverTimestamp() });
    transaction.update(ledgerRef, { reservations: {}, lastMutation: { kind: 'staffChangeRelease', key: cancelKeys[0], keys: cancelKeys, reference: cancelRef, changeId: cancelId } });
    transaction.set(doc(db, 'activityLogs', activityId), staffAppointmentActivity(activityId, 'appointment.changeApproved', cancelRef, ids.branches.one, 'Rules Branch One', decisionStaffUid));
  }));
  const [cancelledAppointment, cancelledChange, cancelledLedger] = await Promise.all([
    adminDb.doc(`appointments/${cancelRef}`).get(), adminDb.doc(`appointments/${cancelRef}/changes/${cancelId}`).get(), adminDb.doc(`slots/${ids.branches.one}__${dayOne}`).get(),
  ]);
  if (cancelledAppointment.data().status !== 'Cancelled' || cancelledChange.data().status !== 'approved'
    || cancelKeys.some(key => key in cancelledLedger.data().reservations)) throw new Error('Staff cancellation approval did not commit consistently.');
  console.log('PASS Staff approves cancellation and releases both reservations atomically');

  // Rejection records the decision while preserving the original reservation.
  const rejectRef = `rule-test-${nonce}-staff-reschedule-rejection`;
  const rejectId = `rule-test-${nonce}-staff-reschedule-reject-request`;
  const rejectKeys = keysFor(9);
  await Promise.all([
    adminDb.doc(`appointments/${rejectRef}`).set(makeAppointment(rejectRef, dayTwo, 9, 'Upcoming', rejectId)),
    adminDb.doc(`appointments/${rejectRef}/changes/${rejectId}`).set({ kind: 'reschedule', status: 'pending', branchId: ids.branches.one, reason: 'Move request', preferredDateKey: dayThree, preferredSlot: '11:00 AM', preferredDoctorId: null, createdAt: new Date() }),
    adminDb.doc(`slots/${ids.branches.one}__${dayTwo}`).set(makeLedger(dayTwo, { [rejectKeys[0]]: rejectRef, [rejectKeys[1]]: rejectRef })),
  ]);
  await as(decisionStaffEmail, async () => runTransaction(db, async transaction => {
    const appointmentRef = doc(db, 'appointments', rejectRef);
    const changeRef = doc(db, 'appointments', rejectRef, 'changes', rejectId);
    const [appointment, change] = await Promise.all([transaction.get(appointmentRef), transaction.get(changeRef)]);
    if (!appointment.exists() || !change.exists()) throw new Error('Rejection fixture is incomplete.');
    const activityId = `${rejectRef}-staff-reject-event`;
    transaction.update(appointmentRef, { pendingChangeId: deleteField(), lastChangeId: rejectId, lastActivityId: activityId, updatedAt: serverTimestamp() });
    transaction.update(changeRef, { status: 'rejected', decisionNote: 'Requested time is unavailable', decidedAt: serverTimestamp() });
    transaction.set(doc(db, 'activityLogs', activityId), staffAppointmentActivity(activityId, 'appointment.changeRejected', rejectRef, ids.branches.one, 'Rules Branch One', decisionStaffUid));
  }));
  const [rejectedAppointment, rejectedChange, rejectedLedger] = await Promise.all([
    adminDb.doc(`appointments/${rejectRef}`).get(), adminDb.doc(`appointments/${rejectRef}/changes/${rejectId}`).get(), adminDb.doc(`slots/${ids.branches.one}__${dayTwo}`).get(),
  ]);
  if (rejectedAppointment.data().dateKey !== dayTwo || rejectedChange.data().status !== 'rejected'
    || rejectKeys.some(key => rejectedLedger.data().reservations[key] !== rejectRef)) throw new Error('Rejected Staff request changed the appointment reservation.');
  console.log('PASS Staff rejects reschedule while preserving appointment and reservations');

  // Cross-date, two-hour reschedule exercises all four atomic writes, including
  // target reservation creation, old reservation release, appointment update,
  // and the patient-visible decision record.
  const moveRef = `rule-test-${nonce}-staff-two-hour-move`;
  const moveId = `rule-test-${nonce}-staff-two-hour-request`;
  const oldKeys = keysFor(9);
  const nextKeys = keysFor(11);
  const oldLedgerRef = doc(db, 'slots', `${ids.branches.one}__${dayThree}`);
  const targetLedgerRef = doc(db, 'slots', `${ids.branches.one}__${dateAt(11)}`);
  const targetDate = dateAt(11);
  await Promise.all([
    adminDb.doc(`appointments/${moveRef}`).set(makeAppointment(moveRef, dayThree, 9, 'Upcoming', moveId)),
    adminDb.doc(`appointments/${moveRef}/changes/${moveId}`).set({ kind: 'reschedule', status: 'pending', branchId: ids.branches.one, reason: 'Patient requested later time', preferredDateKey: targetDate, preferredSlot: '11:00 AM', preferredDoctorId: null, createdAt: new Date() }),
    adminDb.doc(`slots/${oldLedgerRef.id}`).set(makeLedger(dayThree, { [oldKeys[0]]: moveRef, [oldKeys[1]]: moveRef })),
  ]);
  // The Staff client initializes an empty target ledger before the atomic
  // decision transaction; this is harmless if later validation fails.
  await as(decisionStaffEmail, () => setDoc(targetLedgerRef, makeLedger(targetDate, {})));
  await as(decisionStaffEmail, async () => {
    const appointmentRef = doc(db, 'appointments', moveRef);
    const changeRef = doc(db, 'appointments', moveRef, 'changes', moveId);
    const moveActivityId = `${moveRef}-staff-move-event`;
    const movedAppointment = {
      dateKey: targetDate, slot: '11:00 AM', slotKey: '1100', startTime: '11:00', startHour: 11,
      appointmentDate: Timestamp.fromDate(new Date(`${targetDate}T00:00:00+08:00`)),
      appointmentAt: Timestamp.fromDate(new Date(`${targetDate}T11:00:00+08:00`)),
      doctorId, doctorName: 'Staff Decision Doctor', doctorPreference: 'noPreference', preferredDoctorId: null,
      reservationIntervalKeys: nextKeys, pendingChangeId: deleteField(), lastChangeId: moveId, lastActivityId: moveActivityId, updatedAt: serverTimestamp(),
    };
    const decisionBatch = writeBatch(db);
    decisionBatch.update(appointmentRef, movedAppointment);
    decisionBatch.set(doc(db, 'activityLogs', moveActivityId), staffAppointmentActivity(moveActivityId, 'appointment.changeApproved', moveRef, ids.branches.one, 'Rules Branch One', decisionStaffUid));
    decisionBatch.update(changeRef, { status: 'approved', actualDoctorId: doctorId, decisionNote: 'Approved in Emulator', decidedAt: serverTimestamp() });
    decisionBatch.update(targetLedgerRef, {
      [`reservations.${nextKeys[0]}`]: moveRef,
      [`reservations.${nextKeys[1]}`]: moveRef,
      lastMutation: { kind: 'staffMoveReserve', reference: moveRef, changeId: moveId, key: nextKeys[0], keys: nextKeys },
    });
    decisionBatch.update(oldLedgerRef, {
      [`reservations.${oldKeys[0]}`]: deleteField(),
      [`reservations.${oldKeys[1]}`]: deleteField(),
      lastMutation: { kind: 'staffMoveRelease', reference: moveRef, changeId: moveId, keys: oldKeys },
    });
    await decisionBatch.commit();
  });
  const [moved, moveChange, releasedLedger, reservedLedger] = await Promise.all([
    adminDb.doc(`appointments/${moveRef}`).get(), adminDb.doc(`appointments/${moveRef}/changes/${moveId}`).get(),
    adminDb.doc(`slots/${oldLedgerRef.id}`).get(), adminDb.doc(`slots/${targetLedgerRef.id}`).get(),
  ]);
  if (moved.data().dateKey !== targetDate || moved.data().status !== 'Upcoming' || moveChange.data().status !== 'approved'
    || oldKeys.some(key => key in releasedLedger.data().reservations)
    || nextKeys.some(key => reservedLedger.data().reservations[key] !== moveRef)) {
    throw new Error('Staff cross-date reschedule did not preserve appointment/ledger integrity.');
  }
  console.log('PASS Staff atomically moves a two-hour appointment across date ledgers within the Rules access budget');

  // A Staff approval cannot move an existing appointment onto a doctor date
  // exception. The five-write batch must fail as a whole, retaining the old
  // appointment fields, pending request, and both old reservations.
  const blockedMoveRef = `rule-test-${nonce}-staff-blocked-date-move`;
  const blockedMoveId = `rule-test-${nonce}-staff-blocked-date-request`;
  const blockedOldDate = dateAt(13);
  const blockedTargetDate = dateAt(14);
  const blockedOldKeys = keysFor(9);
  const blockedNextKeys = keysFor(11);
  const blockedOldLedgerRef = doc(db, 'slots', `${ids.branches.one}__${blockedOldDate}`);
  const blockedTargetLedgerRef = doc(db, 'slots', `${ids.branches.one}__${blockedTargetDate}`);
  await Promise.all([
    adminDb.doc(`appointments/${blockedMoveRef}`).set(makeAppointment(blockedMoveRef, blockedOldDate, 9, 'Upcoming', blockedMoveId)),
    adminDb.doc(`appointments/${blockedMoveRef}/changes/${blockedMoveId}`).set({ kind: 'reschedule', status: 'pending', branchId: ids.branches.one, reason: 'Move into unavailable date', preferredDateKey: blockedTargetDate, preferredSlot: '11:00 AM', preferredDoctorId: null, createdAt: new Date() }),
    adminDb.doc(`slots/${blockedOldLedgerRef.id}`).set(makeLedger(blockedOldDate, { [blockedOldKeys[0]]: blockedMoveRef, [blockedOldKeys[1]]: blockedMoveRef })),
    adminDb.doc(`slots/${blockedTargetLedgerRef.id}`).set(makeLedger(blockedTargetDate, {})),
    adminDb.doc(`branches/${ids.branches.one}`).update({ unavailableSlots: ['1100'] }),
  ]);
  await as(decisionStaffEmail, async () => {
    const activityId = `${blockedMoveRef}-staff-move-event`;
    const batch = writeBatch(db);
    batch.update(doc(db, 'appointments', blockedMoveRef), {
      dateKey: blockedTargetDate, slot: '11:00 AM', slotKey: '1100', startTime: '11:00', startHour: 11,
      appointmentDate: Timestamp.fromDate(new Date(`${blockedTargetDate}T00:00:00+08:00`)),
      appointmentAt: Timestamp.fromDate(new Date(`${blockedTargetDate}T11:00:00+08:00`)),
      reservationIntervalKeys: blockedNextKeys, pendingChangeId: deleteField(), lastChangeId: blockedMoveId,
      lastActivityId: activityId, updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'activityLogs', activityId), staffAppointmentActivity(activityId, 'appointment.changeApproved', blockedMoveRef, ids.branches.one, 'Rules Branch One', decisionStaffUid));
    batch.update(doc(db, 'appointments', blockedMoveRef, 'changes', blockedMoveId), {
      status: 'approved', actualDoctorId: doctorId, decisionNote: 'Blocked date test', decidedAt: serverTimestamp(),
    });
    batch.update(blockedTargetLedgerRef, {
      [`reservations.${blockedNextKeys[0]}`]: blockedMoveRef,
      [`reservations.${blockedNextKeys[1]}`]: blockedMoveRef,
      lastMutation: { kind: 'staffMoveReserve', reference: blockedMoveRef, changeId: blockedMoveId, key: blockedNextKeys[0], keys: blockedNextKeys },
    });
    batch.update(blockedOldLedgerRef, {
      [`reservations.${blockedOldKeys[0]}`]: deleteField(),
      [`reservations.${blockedOldKeys[1]}`]: deleteField(),
      lastMutation: { kind: 'staffMoveRelease', reference: blockedMoveRef, changeId: blockedMoveId, keys: blockedOldKeys },
    });
    await expectDenied('Staff cannot approve a two-hour reschedule that overlaps a branch-wide unavailable time', () => batch.commit());
  });
  const [blockedAppointmentAfter, blockedChangeAfter, blockedOldLedgerAfter, blockedTargetLedgerAfter, blockedMoveActivity] = await Promise.all([
    adminDb.doc(`appointments/${blockedMoveRef}`).get(), adminDb.doc(`appointments/${blockedMoveRef}/changes/${blockedMoveId}`).get(),
    adminDb.doc(`slots/${blockedOldLedgerRef.id}`).get(), adminDb.doc(`slots/${blockedTargetLedgerRef.id}`).get(),
    adminDb.doc(`activityLogs/${blockedMoveRef}-staff-move-event`).get(),
  ]);
  if (blockedAppointmentAfter.data().dateKey !== blockedOldDate || blockedChangeAfter.data().status !== 'pending'
    || blockedOldKeys.some(key => blockedOldLedgerAfter.data().reservations[key] !== blockedMoveRef)
    || blockedNextKeys.some(key => key in blockedTargetLedgerAfter.data().reservations)
    || blockedMoveActivity.exists) {
    throw new Error('Rejected recurring-slot Staff reschedule changed its appointment, request, reservation, or activity record.');
  }
  await adminDb.doc(`branches/${ids.branches.one}`).update({ unavailableSlots: FieldValue.delete() });
  console.log('PASS Staff two-hour reschedule into a branch-wide unavailable time is rejected atomically');

  // Two Staff approvals racing for the same doctor and two-hour interval must
  // never overwrite one another. The losing four-write batch must roll back,
  // including its appointment, change record, and old reservations.
  const raceTargetDate = dateAt(22);
  const raceTargetLedger = doc(db, 'slots', `${ids.branches.one}__${raceTargetDate}`);
  await as(decisionStaffEmail, () => setDoc(raceTargetLedger, makeLedger(raceTargetDate, {})));
  const raceRequests = [
    { reference: `rule-test-${nonce}-staff-race-one`, changeId: `rule-test-${nonce}-staff-race-one-change`, dateKey: dateAt(20) },
    { reference: `rule-test-${nonce}-staff-race-two`, changeId: `rule-test-${nonce}-staff-race-two-change`, dateKey: dateAt(21) },
  ];
  await Promise.all(raceRequests.flatMap(item => {
    const oldKeys = keysFor(9);
    return [
      adminDb.doc(`appointments/${item.reference}`).set(makeAppointment(item.reference, item.dateKey, 9, 'Upcoming', item.changeId)),
      adminDb.doc(`appointments/${item.reference}/changes/${item.changeId}`).set({ kind: 'reschedule', status: 'pending', branchId: ids.branches.one, reason: 'Concurrent reschedule test', preferredDateKey: raceTargetDate, preferredSlot: '11:00 AM', preferredDoctorId: null, createdAt: new Date() }),
      adminDb.doc(`slots/${ids.branches.one}__${item.dateKey}`).set(makeLedger(item.dateKey, { [oldKeys[0]]: item.reference, [oldKeys[1]]: item.reference })),
    ];
  }));
  const raceKeys = keysFor(11);
  const raceBatches = raceRequests.map(item => {
    const oldKeys = keysFor(9);
    const batch = writeBatch(db);
    const activityId = `${item.reference}-staff-move-event`;
    batch.update(doc(db, 'appointments', item.reference), {
      dateKey: raceTargetDate, slot: '11:00 AM', slotKey: '1100', startTime: '11:00', startHour: 11,
      appointmentDate: Timestamp.fromDate(new Date(`${raceTargetDate}T00:00:00+08:00`)),
      appointmentAt: Timestamp.fromDate(new Date(`${raceTargetDate}T11:00:00+08:00`)),
      doctorId, doctorName: 'Staff Decision Doctor', doctorPreference: 'noPreference', preferredDoctorId: null,
      reservationIntervalKeys: raceKeys, pendingChangeId: deleteField(), lastChangeId: item.changeId, lastActivityId: activityId, updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'activityLogs', activityId), staffAppointmentActivity(activityId, 'appointment.changeApproved', item.reference, ids.branches.one, 'Rules Branch One', decisionStaffUid));
    batch.update(doc(db, 'appointments', item.reference, 'changes', item.changeId), {
      status: 'approved', actualDoctorId: doctorId, decisionNote: 'Concurrent test', decidedAt: serverTimestamp(),
    });
    batch.update(raceTargetLedger, {
      [`reservations.${raceKeys[0]}`]: item.reference,
      [`reservations.${raceKeys[1]}`]: item.reference,
      lastMutation: { kind: 'staffMoveReserve', reference: item.reference, changeId: item.changeId, key: raceKeys[0], keys: raceKeys },
    });
    batch.update(doc(db, 'slots', `${ids.branches.one}__${item.dateKey}`), {
      [`reservations.${oldKeys[0]}`]: deleteField(),
      [`reservations.${oldKeys[1]}`]: deleteField(),
      lastMutation: { kind: 'staffMoveRelease', reference: item.reference, changeId: item.changeId, keys: oldKeys },
    });
    return batch;
  });
  let raceResults;
  await as(decisionStaffEmail, async () => { raceResults = await Promise.allSettled(raceBatches.map(batch => batch.commit())); });
  if (raceResults.filter(result => result.status === 'fulfilled').length !== 1) {
    throw new Error('Concurrent Staff reschedules did not produce exactly one winner.');
  }
  const raceState = await Promise.all(raceRequests.map(async item => ({
    appointment: (await adminDb.doc(`appointments/${item.reference}`).get()).data(),
    change: (await adminDb.doc(`appointments/${item.reference}/changes/${item.changeId}`).get()).data(),
    ledger: (await adminDb.doc(`slots/${ids.branches.one}__${item.dateKey}`).get()).data(),
  })));
  const raceTargetState = (await adminDb.doc(`slots/${ids.branches.one}__${raceTargetDate}`).get()).data();
  const winnerReference = raceRequests.find(item => raceTargetState.reservations[raceKeys[0]] === item.reference)?.reference;
  if (!winnerReference || raceTargetState.reservations[raceKeys[1]] !== winnerReference) {
    throw new Error('Concurrent Staff reschedule reservation ownership was overwritten or split.');
  }
  const loser = raceRequests.find(item => item.reference !== winnerReference);
  if (!loser) throw new Error('Concurrent reschedule loser could not be identified.');
  const loserState = raceState[raceRequests.findIndex(item => item.reference === loser.reference)];
  if (loserState.appointment.dateKey !== loser.dateKey || loserState.change.status !== 'pending'
    || keysFor(9).some(key => loserState.ledger.reservations[key] !== loser.reference)) {
    throw new Error('Losing concurrent reschedule changed the original appointment or reservation.');
  }
  console.log('PASS Concurrent Staff reschedules cannot overwrite reservations and the losing batch preserves the original appointment');
  await as(emails.patient, async () => {
    const visible = await getDoc(doc(db, 'appointments', moveRef, 'changes', moveId));
    if (visible.data().status !== 'approved' || visible.data().actualDoctorId !== doctorId) throw new Error('Patient cannot see the approved Staff decision.');
  });
  console.log('PASS Patient can read Staff reschedule decision and assigned doctor');
}

async function testLegacyClosureBackfill() {
  const closedDate = '2099-04-25';
  const openDate = '2099-04-26';
  const ledgerId = `${ids.branches.two}__${closedDate}`;
  const historicReference = `rule-test-${nonce}-historic-closure-reservation`;
  await adminDb.collection('schedules').doc(ids.branches.two).set({
    open: '09:00', close: '17:00', duration: 30, operatingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'], blockedSlots: [],
    closedDates: [{ dateKey: closedDate, reason: 'Historical closure' }],
  });
  await adminDb.collection('slots').doc(ledgerId).set({
    branchId: ids.branches.two, dateKey: closedDate, schemaVersion: 2,
    reservations: { 'legacy__0900': historicReference }, blockedIntervals: {},
    isClosed: false, closedReason: null, lastMutation: null,
  });

  await as(emails.admin, async () => {
    await expectAllowed('Admin can index a legacy closure while preserving ledger reservations', () => updateDoc(doc(db, 'slots', ledgerId), {
      isClosed: true, closedReason: 'Historical closure', lastMutation: { kind: 'legacyClosureBackfill' },
    }));
    await expectAllowed('Admin can store the keyed legacy closure index without changing the legacy list', () => updateDoc(doc(db, 'schedules', ids.branches.two), {
      legacyClosedDateKeys: { [closedDate]: 'Historical closure' },
    }));
  });

  const migratedLedger = await adminDb.collection('slots').doc(ledgerId).get();
  if (migratedLedger.data().reservations['legacy__0900'] !== historicReference || migratedLedger.data().isClosed !== true) {
    throw new Error('Legacy closure indexing failed to preserve a reservation or closure state.');
  }
  const migratedSchedule = await adminDb.collection('schedules').doc(ids.branches.two).get();
  if (migratedSchedule.data().closedDates[0].dateKey !== closedDate) {
    throw new Error('Legacy schedule closure history was modified.');
  }

  await as(emails.patient, async () => {
    const closedReference = `rule-test-${nonce}-indexed-closure-bypass`;
    const closedBatch = writeBatch(db);
    closedBatch.set(doc(db, 'appointments', closedReference), {
      reference: closedReference, uid: ids.users.patient, branchId: ids.branches.two,
      branchName: 'Rules Branch Two', branchAddress: 'One Street', branchPhone: '09123456789',
      dateKey: closedDate, slot: '10:00 AM', slotKey: '1000', fullName: 'Rules Patient',
      email: emails.patient, phone: '09123456789', reason: 'Closed date bypass', status: 'Requested',
      durationMinutes: 60, reservationIntervalKeys: ['legacy__1000'], createdAt: serverTimestamp(),
    });
    closedBatch.set(doc(db, 'slots', `${ids.branches.two}_${closedDate}_1000`), {
      branchId: ids.branches.two, dateKey: closedDate, slotKey: '1000', slot: '10:00 AM', reference: closedReference,
    });
    closedBatch.set(doc(db, 'slots', ledgerId), {
      branchId: ids.branches.two, dateKey: closedDate, schemaVersion: 2,
      reservations: { 'legacy__0900': historicReference, 'legacy__1000': closedReference },
      blockedIntervals: {}, isClosed: false, closedReason: null,
      lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: closedReference },
    });
    await expectDenied('Patient cannot bypass an indexed legacy closure', () => closedBatch.commit());

    const openReference = `rule-test-${nonce}-open-date-after-index`;
    const openBatch = writeBatch(db);
    openBatch.set(doc(db, 'appointments', openReference), {
      reference: openReference, uid: ids.users.patient, branchId: ids.branches.two,
      branchName: 'Rules Branch Two', branchAddress: 'One Street', branchPhone: '09123456789',
      dateKey: openDate, slot: '10:00 AM', slotKey: '1000', fullName: 'Rules Patient',
      email: emails.patient, phone: '09123456789', reason: 'Open date remains bookable', status: 'Requested',
      durationMinutes: 60, reservationIntervalKeys: ['legacy__1000'], createdAt: serverTimestamp(),
    });
    openBatch.set(doc(db, 'slots', `${ids.branches.two}_${openDate}_1000`), {
      branchId: ids.branches.two, dateKey: openDate, slotKey: '1000', slot: '10:00 AM', reference: openReference,
    });
    openBatch.set(doc(db, 'slots', `${ids.branches.two}__${openDate}`), {
      branchId: ids.branches.two, dateKey: openDate, schemaVersion: 2,
      reservations: { 'legacy__1000': openReference }, blockedIntervals: {},
      isClosed: false, closedReason: null,
      lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: openReference },
    });
    await expectAllowed('A non-closed date remains bookable after closure indexing', () => openBatch.commit());
  });
}

async function testScheduleBookingConcurrency() {
  const raceDate = '2099-04-13';
  const ledgerId = `${ids.branches.one}__${raceDate}`;
  const appointmentRef = `rule-test-${nonce}-schedule-race-booking`;
  const legacySlotId = `${ids.branches.one}_${raceDate}_1000`;
  await adminDb.collection('slots').doc(ledgerId).set({
    branchId: ids.branches.one, dateKey: raceDate, schemaVersion: 2,
    reservations: {}, blockedIntervals: {}, isClosed: false, closedReason: null, lastMutation: null,
  });
  const patientApp = initializeClientApp({ apiKey: 'emulator-only-fake-key', authDomain: 'localhost', projectId }, `race-patient-${randomUUID()}`);
  const patientAuth = getAuth(patientApp);
  const patientDb = getFirestore(patientApp);
  connectAuthEmulator(patientAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(patientDb, '127.0.0.1', 8080);
  const staffApp = initializeClientApp({ apiKey: 'emulator-only-fake-key', authDomain: 'localhost', projectId }, `race-staff-${randomUUID()}`);
  const staffAuth = getAuth(staffApp);
  const staffDb = getFirestore(staffApp);
  connectAuthEmulator(staffAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(staffDb, '127.0.0.1', 8080);
  await Promise.all([
    signInWithEmailAndPassword(patientAuth, emails.patient, password),
    signInWithEmailAndPassword(staffAuth, emails.staff, password),
  ]);

  const booking = runTransaction(patientDb, async transaction => {
    const branchRef = doc(patientDb, 'branches', ids.branches.one);
    const scheduleRef = doc(patientDb, 'schedules', ids.branches.one);
    const ledgerRef = doc(patientDb, 'slots', ledgerId);
    const [branch, schedule, ledgerSnapshot] = await Promise.all([
      transaction.get(branchRef), transaction.get(scheduleRef), transaction.get(ledgerRef),
    ]);
    if (!branch.exists() || branch.data().active !== true || !schedule.exists()) throw new Error('Booking prerequisites missing.');
    const ledger = ledgerSnapshot.exists() ? ledgerSnapshot.data() : {
      branchId: ids.branches.one, dateKey: raceDate, schemaVersion: 2,
      reservations: {}, blockedIntervals: {}, isClosed: false, closedReason: null, lastMutation: null,
    };
    if (ledger.isClosed || ledger.blockedIntervals?.['1000'] === true || ledger.reservations?.['legacy__1000']) {
      throw new Error('Booking lost the race to a schedule change or reservation.');
    }
    const appointment = {
      reference: appointmentRef, uid: ids.users.patient, branchId: ids.branches.one,
      branchName: 'Rules Branch One', branchAddress: 'One Street', branchPhone: '09123456789',
      dateKey: raceDate, slot: '10:00', slotKey: '1000', fullName: 'Race Patient',
      email: emails.patient, phone: '09123456789', reason: 'Atomic block race', status: 'Requested',
      durationMinutes: 60, reservationIntervalKeys: ['legacy__1000'], createdAt: serverTimestamp(),
    };
    transaction.set(doc(patientDb, 'appointments', appointmentRef), appointment);
    transaction.set(doc(patientDb, 'slots', legacySlotId), {
      branchId: ids.branches.one, dateKey: raceDate, slotKey: '1000', slot: '10:00', reference: appointmentRef,
    });
    transaction.set(ledgerRef, {
      ...ledger,
      reservations: { ...ledger.reservations, 'legacy__1000': appointmentRef },
      lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: appointmentRef },
    });
  });

  const block = runTransaction(staffDb, async transaction => {
    const scheduleRef = doc(staffDb, 'schedules', ids.branches.one);
    const ledgerRef = doc(staffDb, 'slots', ledgerId);
    const [schedule, ledgerSnapshot] = await Promise.all([transaction.get(scheduleRef), transaction.get(ledgerRef)]);
    if (!schedule.exists()) throw new Error('Schedule prerequisites missing.');
    const ledger = ledgerSnapshot.exists() ? ledgerSnapshot.data() : {
      branchId: ids.branches.one, dateKey: raceDate, schemaVersion: 2,
      reservations: {}, blockedIntervals: {}, isClosed: false, closedReason: null, lastMutation: null,
    };
    if (Object.keys(ledger.reservations ?? {}).length > 0) throw new Error('A reservation won the race.');
    const activityId = `rule-test-${nonce}-schedule-race-block-event`;
    transaction.set(ledgerRef, {
      ...ledger,
      blockedIntervals: { ...ledger.blockedIntervals, '1000': true },
      lastMutation: null,
      lastActivityId: activityId,
    });
    transaction.set(doc(staffDb, 'activityLogs', activityId), {
      actorUid: ids.users.staff, actorName: 'Rules staff', actorRole: 'staff', action: 'schedule.blocked',
      targetType: 'schedule', targetId: raceDate, targetName: `Schedule exceptions ${raceDate}`,
      branchId: ids.branches.one, branchName: 'Rules Branch One', createdAt: serverTimestamp(),
    });
  });

  const outcomes = await Promise.allSettled([booking, block]);
  const winners = outcomes.filter(item => item.status === 'fulfilled').length;
  if (winners !== 1) throw new Error(`Expected exactly one booking/schedule operation to win, observed ${winners}.`);
  const ledger = (await adminDb.collection('slots').doc(ledgerId).get()).data();
  const appointmentSnapshot = await adminDb.collection('appointments').doc(appointmentRef).get();
  const slotSnapshot = await adminDb.collection('slots').doc(legacySlotId).get();
  const hasReservation = ledger.reservations?.['legacy__1000'] === appointmentRef;
  const isBlocked = ledger.blockedIntervals?.['1000'] === true;
  if (hasReservation === isBlocked) throw new Error('Race left both reservation and block, or neither state.');
  if (appointmentSnapshot.exists !== hasReservation || slotSnapshot.exists !== hasReservation) {
    throw new Error('Race left appointment/slot writes inconsistent with ledger ownership.');
  }
  console.log(`PASS simultaneous schedule block and booking are serialized (${hasReservation ? 'booking' : 'block'} won)`);

  const closedDate = '2099-04-14';
  await adminDb.collection('slots').doc(`${ids.branches.one}__${closedDate}`).set({
    branchId: ids.branches.one, dateKey: closedDate, schemaVersion: 2, reservations: {},
    blockedIntervals: {}, isClosed: true, closedReason: 'Emulator closure test', lastMutation: null,
  });
  await signOut(patientAuth);
  await signInWithEmailAndPassword(patientAuth, emails.patient, password);
  const closedAppointmentRef = `rule-test-${nonce}-closed-booking`;
  const closedSlotId = `${ids.branches.one}_${closedDate}_1000`;
  const closedBatch = writeBatch(patientDb);
  closedBatch.set(doc(patientDb, 'appointments', closedAppointmentRef), {
    reference: closedAppointmentRef, uid: ids.users.patient, branchId: ids.branches.one,
    branchName: 'Rules Branch One', branchAddress: 'One Street', branchPhone: '09123456789',
    dateKey: closedDate, slot: '10:00', slotKey: '1000', fullName: 'Closed Date Patient',
    email: emails.patient, phone: '09123456789', reason: 'Closed date test', status: 'Requested',
    durationMinutes: 60, reservationIntervalKeys: ['legacy__1000'], createdAt: serverTimestamp(),
  });
  closedBatch.set(doc(patientDb, 'slots', closedSlotId), {
    branchId: ids.branches.one, dateKey: closedDate, slotKey: '1000', slot: '10:00', reference: closedAppointmentRef,
  });
  closedBatch.update(doc(patientDb, 'slots', `${ids.branches.one}__${closedDate}`), {
    reservations: { 'legacy__1000': closedAppointmentRef },
    lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: closedAppointmentRef },
  });
  await expectDenied('Closed-date ledger rejects patient booking', () => closedBatch.commit());

  const blockedDate = '2099-04-16';
  await adminDb.collection('slots').doc(`${ids.branches.one}__${blockedDate}`).set({
    branchId: ids.branches.one, dateKey: blockedDate, schemaVersion: 2, reservations: {},
    blockedIntervals: { '1000': true }, isClosed: false, closedReason: null, lastMutation: null,
  });
  const blockedReference = `rule-test-${nonce}-blocked-booking`;
  const blockedBatch = writeBatch(patientDb);
  blockedBatch.set(doc(patientDb, 'appointments', blockedReference), {
    reference: blockedReference, uid: ids.users.patient, branchId: ids.branches.one,
    branchName: 'Rules Branch One', branchAddress: 'One Street', branchPhone: '09123456789',
    dateKey: blockedDate, slot: '10:00', slotKey: '1000', fullName: 'Blocked Interval Patient',
    email: emails.patient, phone: '09123456789', reason: 'Blocked interval test', status: 'Requested',
    durationMinutes: 60, reservationIntervalKeys: ['legacy__1000'], createdAt: serverTimestamp(),
  });
  blockedBatch.set(doc(patientDb, 'slots', `${ids.branches.one}_${blockedDate}_1000`), {
    branchId: ids.branches.one, dateKey: blockedDate, slotKey: '1000', slot: '10:00', reference: blockedReference,
  });
  blockedBatch.update(doc(patientDb, 'slots', `${ids.branches.one}__${blockedDate}`), {
    reservations: { 'legacy__1000': blockedReference },
    lastMutation: { kind: 'reserve', key: 'legacy__1000', reference: blockedReference },
  });
  await expectDenied('Blocked interval ledger rejects patient booking', () => blockedBatch.commit());
  await signOut(patientAuth).catch(() => undefined);
  await signOut(staffAuth).catch(() => undefined);
  await deleteApp(patientApp);
  await deleteApp(staffApp);
}

let emails;
try {
  emails = await seed();
  await testPublicAndStaffReads();
  await testPatientAndAdminPermissions();
  await testActivityLogRules();
  await testPatientDoctorLedgerBooking();
  await testStaffPatientChangeDecisions();
  await testLegacyClosureBackfill();
  await testScheduleBookingConcurrency();
  console.log('PASS Firestore rules Emulator suite completed.');
} finally {
  await signOut(auth).catch(() => undefined);
  await deleteApp(clientApp);
  await adminApp.delete();
}
