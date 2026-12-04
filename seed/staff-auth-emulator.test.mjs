import { randomUUID } from 'node:crypto';
import { existsSync, rmdirSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const seedDirectory = fileURLToPath(new URL('.', import.meta.url));
const staffScript = fileURLToPath(new URL('./staff.mjs', import.meta.url));
const projectId = 'demo-medicare';
const journalDirectory = join(seedDirectory, '.staff-provisioning');
const journalDirectoryExisted = existsSync(journalDirectory);
const safeProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
const journalFile = join(journalDirectory, `emulator-${safeProjectId}.json`);
const email = `auth-only-${randomUUID()}@example.invalid`;
const name = 'Auth Emulator Test Staff';

if (!process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run only inside the configured local Auth and Firestore Emulators.');
}
if (existsSync(journalFile)) throw new Error('The unique test journal path already exists; refusing to overwrite it.');

function runStaff(command, options, expectedSuccess = true) {
  const args = [staffScript, command, '--target', 'emulator', '--project-id', projectId, ...options];
  const result = spawnSync(process.execPath, args, { cwd: seedDirectory, env: process.env, encoding: 'utf8' });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.error) throw result.error;
  if (expectedSuccess && result.status !== 0) throw new Error(`Staff CLI failed (${result.status}): ${output}`);
  if (!expectedSuccess && result.status === 0) throw new Error(`Staff CLI unexpectedly succeeded: ${output}`);
  return output;
}

function expect(text, pattern, description) {
  if (!pattern.test(text)) throw new Error(`Expected ${description}; output was: ${text}`);
  console.log(`PASS ${description}`);
}

try {
  const created = runStaff('create', ['--email', email, '--name', name]);
  const uid = /^UID: ([A-Za-z0-9_-]+)$/m.exec(created)?.[1];
  const provisioningId = /^Provisioning ID: ([0-9a-f-]{36})$/m.exec(created)?.[1];
  if (!uid || !provisioningId) throw new Error(`Create output did not include the local recovery identifiers: ${created}`);
  expect(created, /disabled Auth account/i, 'CLI creates Auth account disabled and reports identifiers');

  const resumed = runStaff('create', ['--email', email, '--name', name]);
  expect(resumed, new RegExp(`UID: ${uid}`), 're-running create resumes the same marked Auth account');

  const shown = runStaff('show', ['--uid', uid]);
  expect(shown, /"disabled": true/, 'show confirms newly provisioned Auth account is disabled');
  expect(shown, new RegExp(provisioningId), 'show validates the provisioning marker');

  runStaff('activate', ['--uid', uid, '--provisioning-id', provisioningId]);
  expect(runStaff('show', ['--uid', uid]), /"disabled": false/, 'activate enables only the marked Auth account');

  runStaff('deactivate', ['--uid', uid, '--provisioning-id', provisioningId]);
  expect(runStaff('show', ['--uid', uid]), /"disabled": true/, 'deactivate disables the marked Auth account');

  runStaff('reconcile', ['--uid', uid, '--provisioning-id', provisioningId, '--state', 'enabled']);
  expect(runStaff('show', ['--uid', uid]), /"disabled": false/, 'reconciliation repairs Auth enabled state');

  const cleanup = runStaff('reconcile', ['--uid', uid, '--provisioning-id', provisioningId, '--state', 'cleanup']);
  expect(cleanup, /did not inspect or modify Firestore and did not delete anything/i, 'cleanup disables Auth without Firestore access or deletion');
  expect(runStaff('show', ['--uid', uid]), /"disabled": true/, 'cleanup leaves the Auth account disabled');
  console.log('PASS Auth-only Staff provisioning Emulator suite completed.');
} finally {
  // Remove only the unique test journal created by this run. Emulator Auth data
  // is ephemeral and is isolated under the generated demo project ID.
  if (existsSync(journalFile)) unlinkSync(journalFile);
  if (!journalDirectoryExisted && existsSync(journalDirectory)) {
    try { rmdirSync(journalDirectory); } catch { /* Preserve other local journal records. */ }
  }
}
