import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const PROVISIONING_CLAIM = 'medicareStaffProvisioningId';
const PENDING_DISPLAY_PREFIX = '__medicare_staff_pending__:';
const USAGE = `MediCare trusted Staff Authentication manager

Usage:
  npm.cmd --prefix seed run staff -- <command> --target emulator --project-id demo-medicare [options]
  npm.cmd --prefix seed run staff -- <command> --target project --project-id <id> [options]

Commands:
  create       --email <email> --name <name>
  show         (--uid <uid> | --email <email>)
  activate     --uid <uid> --provisioning-id <id>
  deactivate   --uid <uid> --provisioning-id <id>
  reconcile    --uid <uid> --provisioning-id <id> --state enabled|disabled|cleanup

The script manages Firebase Authentication only. It creates accounts disabled. The Admin Portal
creates and manages the matching users/{uid} Firestore profile through Firestore Security Rules.
`;

const ALLOWED_OPTIONS = new Set([
  '--target', '--project-id', '--uid', '--email', '--name', '--provisioning-id', '--state'
]);
const JOURNAL_ROOT = fileURLToPath(new URL('./.staff-provisioning/', import.meta.url));

function parseArguments(args) {
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) return { help: true };
  const [command, ...rest] = args;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const key = rest[index];
    if (!ALLOWED_OPTIONS.has(key)) throw new Error(`Unknown option: ${key}`);
    const value = rest[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`A value is required for ${key}.`);
    if (key in options) throw new Error(`Option ${key} was provided more than once.`);
    options[key] = value;
    index += 1;
  }
  return { command, options };
}

function required(options, ...names) {
  for (const name of names) {
    if (!options[name]?.trim()) throw new Error(`Missing required option ${name}.`);
  }
}

function normalizedEmail(value) {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  return email;
}

function validName(value) {
  const name = value.trim();
  if (!name || name.length > 120) throw new Error('Name must be between 1 and 120 characters.');
  return name;
}

function validateCommand(command, options) {
  if (!['create', 'show', 'activate', 'deactivate', 'reconcile'].includes(command)) {
    throw new Error(`Unknown command: ${command}\n\n${USAGE}`);
  }
  if (!['emulator', 'project'].includes(options['--target'])) throw new Error('--target must be either emulator or project.');
  if (!options['--project-id']?.trim()) throw new Error('--project-id is required.');
  if (command === 'create') {
    required(options, '--email', '--name');
    normalizedEmail(options['--email']);
    validName(options['--name']);
  }
  if (command === 'show') {
    if (Boolean(options['--uid']) === Boolean(options['--email'])) throw new Error('Provide exactly one of --uid or --email.');
    if (options['--email']) normalizedEmail(options['--email']);
  }
  if (['activate', 'deactivate', 'reconcile'].includes(command)) {
    required(options, '--uid', '--provisioning-id');
    if (command === 'reconcile') {
      required(options, '--state');
      if (!['enabled', 'disabled', 'cleanup'].includes(options['--state'])) {
        throw new Error('--state must be enabled, disabled, or cleanup.');
      }
    }
  }
}

function requireLocalHost(variable, port) {
  const value = process.env[variable];
  const expected = new RegExp(`^(localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}$`);
  if (!value || !expected.test(value)) {
    throw new Error(`${variable} must point to localhost on port ${port}. Start the configured Auth and Firestore Emulators first.`);
  }
}

async function confirmProject(projectId) {
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const answer = await prompt.question(`Firebase project selected: ${projectId}\nType the exact project ID to continue: `);
    if (answer.trim() !== projectId) throw new Error('Project confirmation did not match. No operation was run.');
  } finally {
    prompt.close();
  }
}

async function initializeFirebase(target, projectId) {
  if (target === 'emulator') {
    if (!projectId.startsWith('demo-')) throw new Error('Emulator mode requires a demo-* project ID.');
    requireLocalHost('FIREBASE_AUTH_EMULATOR_HOST', 9099);
    // Keep the approved two-emulator guard even though this script does not access Firestore.
    requireLocalHost('FIRESTORE_EMULATOR_HOST', 8080);
    initializeApp({ projectId });
    return;
  }

  const emulatorVariables = ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST'];
  const configuredEmulators = emulatorVariables.filter(name => process.env[name] !== undefined);
  if (configuredEmulators.length) {
    throw new Error(`Project mode refuses configured Emulator host variables (${configuredEmulators.join(', ')}). Clear them before selecting a Firebase project.`);
  }

  const serviceAccountPath = new URL('./serviceAccountKey.json', import.meta.url);
  let serviceAccount;
  try {
    serviceAccount = JSON.parse(readFileSync(serviceAccountPath, 'utf8'));
  } catch {
    throw new Error('The ignored local seed/serviceAccountKey.json file is required for project mode. No credentials were displayed.');
  }
  if (serviceAccount.project_id !== projectId) throw new Error('The service-account project ID does not match --project-id.');
  await confirmProject(projectId);
  initializeApp({ credential: cert(serviceAccount), projectId });
}

function markerDisplayName(provisioningId) {
  return `${PENDING_DISPLAY_PREFIX}${provisioningId}`;
}

function markerMatches(authUser, provisioningId) {
  return authUser.customClaims?.[PROVISIONING_CLAIM] === provisioningId
    || authUser.displayName === markerDisplayName(provisioningId);
}

function journalPath(target, projectId) {
  const safeProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(JOURNAL_ROOT, `${target}-${safeProjectId}.json`);
}

function readJournal(path) {
  try {
    const journal = JSON.parse(readFileSync(path, 'utf8'));
    if (!journal || typeof journal !== 'object' || !Array.isArray(journal.records)) throw new Error('invalid');
    return journal;
  } catch (error) {
    if (error?.code === 'ENOENT') return { version: 1, records: [] };
    throw new Error('The local Staff provisioning journal is unreadable. Preserve it and resolve the file issue before continuing.');
  }
}

function writeJournal(path, journal) {
  mkdirSync(JOURNAL_ROOT, { recursive: true });
  const temporaryPath = `${path}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(journal, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  renameSync(temporaryPath, path);
}

function journalRecord(journal, target, projectId, uid) {
  return journal.records.find(record => record.uid === uid && record.target === target && record.projectId === projectId) ?? null;
}

function verifyJournalRecord(record, authUser, provisioningId) {
  if (!record || record.provisioningId !== provisioningId
    || record.email.toLowerCase() !== (authUser.email ?? '').toLowerCase()
    || !markerMatches(authUser, provisioningId)) {
    throw new Error('The Auth account does not match a locally journaled Staff provisioning record and marker. It was left unchanged.');
  }
}

async function getAuthUser(auth, uid) {
  try {
    return await auth.getUser(uid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') return null;
    throw error;
  }
}

async function getManagedUser(auth, journal, target, projectId, uid, provisioningId) {
  const user = await getAuthUser(auth, uid);
  if (!user) throw new Error(`No Auth account exists for UID ${uid}. No action was performed.`);
  const record = journalRecord(journal, target, projectId, uid);
  verifyJournalRecord(record, user, provisioningId);
  return { user, record };
}

async function persistRecord(path, journal, record) {
  const index = journal.records.findIndex(item => item.uid === record.uid && item.target === record.target && item.projectId === record.projectId);
  if (index === -1) journal.records.push(record);
  else journal.records[index] = record;
  writeJournal(path, journal);
}

async function createStaff(auth, journal, path, target, projectId, options) {
  const email = normalizedEmail(options['--email']);
  const name = validName(options['--name']);
  const byEmail = await auth.getUserByEmail(email).catch(error => {
    if (error?.code === 'auth/user-not-found') return null;
    throw error;
  });

  let record = byEmail
    ? journal.records.find(item => item.target === target && item.projectId === projectId && item.email.toLowerCase() === email)
    : null;

  if (byEmail) {
    if (!record) throw new Error('An Auth account already uses this email and has no matching local provisioning journal entry. It was not adopted or modified.');
    verifyJournalRecord(record, byEmail, record.provisioningId);
    if (record.uid !== byEmail.uid) throw new Error('The journal UID does not match the Auth account. No account was changed.');
  } else if (!record) {
    record = {
      uid: randomUUID(),
      provisioningId: randomUUID(),
      email,
      name,
      target,
      projectId,
      status: 'reserved',
      createdAt: new Date().toISOString()
    };
    await persistRecord(path, journal, record);
  }

  if (record.email.toLowerCase() !== email) throw new Error('The local journal email does not match this request. No Auth account was changed.');
  try {
    const current = await getAuthUser(auth, record.uid);
    let user = current;
    if (!user) {
      user = await auth.createUser({
        uid: record.uid,
        email,
        emailVerified: false,
        displayName: markerDisplayName(record.provisioningId),
        password: randomBytes(48).toString('base64url'),
        disabled: true
      });
    } else {
      verifyJournalRecord(record, user, record.provisioningId);
    }

    const customClaims = { ...(user.customClaims ?? {}), [PROVISIONING_CLAIM]: record.provisioningId };
    await auth.setCustomUserClaims(user.uid, customClaims);
    await auth.updateUser(user.uid, { displayName: name, disabled: true });
    record = { ...record, status: 'auth-created', updatedAt: new Date().toISOString() };
    await persistRecord(path, journal, record);
  } catch (error) {
    throw new Error(`Auth provisioning may be incomplete for UID ${record.uid} (provisioning ID ${record.provisioningId}). If the account was created, it remains disabled. Preserve the local journal and rerun create with the same email and name to resume; if the account cannot be matched to the journal marker, stop for manual review. Details: ${error.message ?? 'Unknown error.'}`);
  }

  console.log(`Created or resumed a disabled Auth account for ${email}.`);
  console.log(`UID: ${record.uid}`);
  console.log(`Provisioning ID: ${record.provisioningId}`);
  console.log('No password was displayed. Create the matching inactive Firestore profile in the Admin Portal before enabling Staff access.');
}

async function showStaff(auth, journal, target, projectId, options) {
  let user;
  if (options['--uid']) user = await getAuthUser(auth, options['--uid']);
  else user = await auth.getUserByEmail(normalizedEmail(options['--email'])).catch(error => {
    if (error?.code === 'auth/user-not-found') return null;
    throw error;
  });
  if (!user) throw new Error('No Auth account was found.');
  const record = journalRecord(journal, target, projectId, user.uid);
  if (!record || !markerMatches(user, record.provisioningId) || record.email.toLowerCase() !== (user.email ?? '').toLowerCase()) {
    throw new Error('The Auth account is not verifiably managed by this local Staff provisioning workflow. No account details were displayed.');
  }
  console.log(JSON.stringify({
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    disabled: user.disabled,
    emailVerified: user.emailVerified,
    provisioningId: record.provisioningId,
    authState: record.status
  }, null, 2));
  console.log('Firestore profile state is not checked by this Auth-only tool. Verify it in the Admin Portal.');
}

async function setAuthEnabled(auth, journal, path, target, projectId, uid, provisioningId, enabled) {
  const { record } = await getManagedUser(auth, journal, target, projectId, uid, provisioningId);
  try {
    await auth.updateUser(uid, { disabled: !enabled });
  } catch (error) {
    throw new Error(`Auth ${enabled ? 'enable' : 'disable'} state could not be confirmed for UID ${uid}. Check the account with show or Firebase Console before retrying. Firestore profile state was not checked. Details: ${error.message ?? 'Unknown error.'}`);
  }
  const updated = { ...record, status: enabled ? 'auth-enabled' : 'auth-disabled', updatedAt: new Date().toISOString() };
  try {
    await persistRecord(path, journal, updated);
  } catch (error) {
    throw new Error(`Auth account ${uid} is now ${enabled ? 'enabled' : 'disabled'}, but the local journal could not be updated. Verify Auth with show before resuming. Firestore profile state was not checked. Details: ${error.message ?? 'Unknown error.'}`);
  }
  console.log(`Firebase Authentication account ${uid} is now ${enabled ? 'enabled' : 'disabled'}.`);
  if (enabled) {
    console.log('This tool cannot verify the Firestore profile. Staff access still requires an active, complete profile on an active branch.');
  } else {
    console.log('This tool cannot verify Firestore active:false. Confirm the profile is inactive in the Admin Portal before considering Staff access blocked.');
  }
}

async function reconcile(auth, journal, path, target, projectId, options) {
  const enabled = options['--state'] === 'enabled';
  await setAuthEnabled(auth, journal, path, target, projectId, options['--uid'], options['--provisioning-id'], enabled);
  if (options['--state'] === 'cleanup') {
    console.log('Cleanup only disabled the marked Auth account. It did not inspect or modify Firestore and did not delete anything.');
  }
}

async function main() {
  const { command, options, help } = parseArguments(process.argv.slice(2));
  if (help) {
    console.log(USAGE);
    return;
  }
  validateCommand(command, options);
  const target = options['--target'];
  const projectId = options['--project-id'];
  await initializeFirebase(target, projectId);

  const auth = getAuth();
  const path = journalPath(target, projectId);
  const journal = readJournal(path);
  if (command === 'create') return createStaff(auth, journal, path, target, projectId, options);
  if (command === 'show') return showStaff(auth, journal, target, projectId, options);
  if (command === 'activate') return setAuthEnabled(auth, journal, path, target, projectId, options['--uid'], options['--provisioning-id'], true);
  if (command === 'deactivate') return setAuthEnabled(auth, journal, path, target, projectId, options['--uid'], options['--provisioning-id'], false);
  return reconcile(auth, journal, path, target, projectId, options);
}

main().catch(error => {
  console.error(`Staff Authentication operation failed: ${error.message ?? 'Unknown error.'}`);
  process.exitCode = 1;
});
