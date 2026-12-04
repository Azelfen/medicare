import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = 'demo-medicare';
const expectedAuthHost = '127.0.0.1:9199';
const expectedFirestoreHost = '127.0.0.1:8085';
const localPassword = 'ClinicDemo!2026';

if (process.env.GCLOUD_PROJECT !== projectId
  || process.env.FIREBASE_AUTH_EMULATOR_HOST !== expectedAuthHost
  || process.env.FIRESTORE_EMULATOR_HOST !== expectedFirestoreHost) {
  throw new Error('Refusing to seed: set GCLOUD_PROJECT=demo-medicare and point both Admin SDK Emulator hosts to the exact local 127.0.0.1 ports 9199 and 8085. No Firebase connection was made.');
}

const app = initializeApp({ projectId }, `presentation-fixtures-${randomUUID()}`);
const auth = getAuth(app);
const db = getFirestore(app);
const now = new Date();
const branchA = 'presentation-branch-a';
const branchB = 'presentation-branch-b';
const doctorA1 = 'presentation-doctor-a1';
const doctorA2 = 'presentation-doctor-a2';
const doctorB1 = 'presentation-doctor-b1';
const serviceConsultation = 'presentation-consultation';
const serviceExtended = 'presentation-extended';

const accounts = [
  { uid: 'presentation-admin', email: 'admin.presentation@example.invalid', role: 'admin' },
  { uid: 'presentation-staff-a', email: 'staff.a.presentation@example.invalid', role: 'staff', branchId: branchA },
  { uid: 'presentation-staff-b', email: 'staff.b.presentation@example.invalid', role: 'staff', branchId: branchB },
  { uid: 'presentation-patient', email: 'patient.presentation@example.invalid', role: 'patient' }
];

const branches = [
  { id: branchA, order: 1, name: 'Presentation Clinic · Branch A', address: 'Local Emulator Fixture A', phone: '09123456780', hours: 'Fixture text; Schedule document is authoritative', active: true },
  { id: branchB, order: 2, name: 'Presentation Clinic · Branch B', address: 'Local Emulator Fixture B', phone: '09123456781', hours: 'Fixture text; Schedule document is authoritative', active: true }
];
const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const windows = Object.fromEntries(weekdays.map(day => [day, { start: '09:00', end: '17:00' }]));
const doctors = [
  { id: doctorA1, name: 'Presentation Doctor A1', specialty: 'General Medicine', branchId: branchA, days: '', active: true, availabilityWindows: windows },
  { id: doctorA2, name: 'Presentation Doctor A2', specialty: 'Family Medicine', branchId: branchA, days: '', active: true, availabilityWindows: windows },
  { id: doctorB1, name: 'Presentation Doctor B1', specialty: 'General Medicine', branchId: branchB, days: '', active: true, availabilityWindows: windows }
];
const services = [
  { id: serviceConsultation, name: 'Presentation Consultation', description: 'Local-only booking fixture', durationMinutes: 60, requirements: 'Emulator presentation only', active: true },
  { id: serviceExtended, name: 'Presentation Extended Visit', description: 'Two-interval local-only fixture', durationMinutes: 120, requirements: 'Emulator presentation only', active: true }
];

const documents = [
  ...accounts.map(account => ({ path: `users/${account.uid}`, data: account.role === 'staff'
    ? { name: `Presentation Staff ${account.branchId === branchA ? 'A' : 'B'}`, email: account.email, phone: '09123456780', role: 'staff', branchId: account.branchId, active: true, provisioningId: randomUUID(), provisioningStatus: 'complete', createdAt: now, updatedAt: now }
    : { name: account.role === 'admin' ? 'Presentation Admin' : 'Presentation Patient', email: account.email, phone: '09123456782', role: account.role, createdAt: now } })),
  ...branches.map(branch => ({ path: `branches/${branch.id}`, data: branch })),
  ...branches.map(branch => ({ path: `schedules/${branch.id}`, data: { open: '09:00', close: '17:00', duration: 60, blockedSlots: [], closedDates: [], legacyClosedDateKeys: {} } })),
  ...doctors.map(doctor => ({ path: `doctors/${doctor.id}`, data: doctor })),
  ...services.map(service => ({ path: `services/${service.id}`, data: { ...service, createdAt: now, updatedAt: now } })),
  { path: `services/${serviceConsultation}/branchAssignments/${branchA}`, data: { serviceId: serviceConsultation, branchId: branchA, serviceActive: true, enabled: true, doctorIds: [doctorA1, doctorA2], updatedAt: now } },
  { path: `services/${serviceConsultation}/branchAssignments/${branchB}`, data: { serviceId: serviceConsultation, branchId: branchB, serviceActive: true, enabled: true, doctorIds: [doctorB1], updatedAt: now } },
  { path: `services/${serviceExtended}/branchAssignments/${branchA}`, data: { serviceId: serviceExtended, branchId: branchA, serviceActive: true, enabled: true, doctorIds: [doctorA1], updatedAt: now } }
];

// Never overwrite an existing fixture or any other local test record.
const accountChecks = await Promise.all(accounts.map(async account => {
  try {
    const existing = await auth.getUser(account.uid);
    if (existing.email !== account.email) throw new Error(`Auth UID ${account.uid} already belongs to a different local account.`);
    return { account, exists: true };
  } catch (error) {
    if (error?.code === 'auth/user-not-found') return { account, exists: false };
    throw error;
  }
}));
const documentRefs = documents.map(item => db.doc(item.path));
const documentChecks = await db.getAll(...documentRefs);
const conflicts = [
  ...accountChecks.filter(item => item.exists).map(item => `Auth account ${item.account.uid}`),
  ...documentChecks.flatMap((snapshot, index) => snapshot.exists ? [`Firestore document ${documents[index].path}`] : [])
];
if (conflicts.length) {
  throw new Error(`No fixture data was written. Existing presentation identifiers must be reviewed and reused or a fresh, explicitly approved Emulator instance chosen:\n${conflicts.join('\n')}`);
}

const createdAccounts = [];
for (const account of accounts) {
  const created = await auth.createUser({
    uid: account.uid,
    email: account.email,
    password: localPassword,
    emailVerified: true,
    displayName: account.role === 'staff' ? `Presentation Staff ${account.branchId === branchA ? 'A' : 'B'}` : account.role === 'admin' ? 'Presentation Admin' : 'Presentation Patient'
  });
  createdAccounts.push(created.uid);
}

try {
  const batch = db.batch();
  for (const item of documents) batch.create(db.doc(item.path), item.data);
  await batch.commit();
} catch (error) {
  throw new Error(`Auth fixtures were created for UIDs ${createdAccounts.join(', ')}, but Firestore fixture creation failed. No existing documents were overwritten or deleted. Review these local Emulator accounts before retrying.`, { cause: error });
}

console.log(`Created ${accounts.length} verified local Auth fixtures and ${documents.length} Firestore fixture documents in ${projectId}.`);
console.log(`Local-only login password: ${localPassword}`);
for (const account of accounts) console.log(`${account.role}: ${account.email} (${account.uid})`);
console.log('Fixtures include two branches, two branch-scoped Staff accounts, a Patient, three doctors with explicit weekly windows, two active services, and configured schedules. No appointment, ledger, legacy migration, or closure-index data was created.');
