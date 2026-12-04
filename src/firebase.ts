import { getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';

const emulatorMode = import.meta.env.VITE_FIREBASE_EMULATOR_MODE === 'true';

interface EmulatorEndpoint {
  host: '127.0.0.1' | 'localhost';
  port: number;
}

function parseEmulatorEndpoint(value: string | undefined, name: string, expectedPort: number): EmulatorEndpoint {
  const match = /^(127\.0\.0\.1|localhost):(\d{1,5})$/.exec(value?.trim() ?? '');
  if (!match || Number(match[2]) !== expectedPort) {
    throw new Error(`${name} must be set to 127.0.0.1:${expectedPort} or localhost:${expectedPort} when local Emulator mode is enabled.`);
  }
  return { host: match[1] as EmulatorEndpoint['host'], port: expectedPort };
}

if (emulatorMode && !import.meta.env.DEV) {
  throw new Error('Firebase Emulator mode is available only in the Vite development server. Remove the Emulator flag before building or deploying.');
}

const authEndpoint = emulatorMode
  ? parseEmulatorEndpoint(import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST, 'VITE_FIREBASE_AUTH_EMULATOR_HOST', 9199)
  : null;
const firestoreEndpoint = emulatorMode
  ? parseEmulatorEndpoint(import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST, 'VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', 8085)
  : null;

// Emulator mode deliberately ignores the root Web App configuration. It uses
// a demo-only project identity so this browser client cannot reach production.
const firebaseConfig = emulatorMode
  ? {
      apiKey: 'emulator-only-fake-key',
      authDomain: 'localhost',
      projectId: 'demo-medicare',
      storageBucket: 'demo-medicare.local',
      messagingSenderId: '000000000000',
      appId: '1:000000000000:web:emulatoronly'
    }
  : {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID
    };

if (!emulatorMode) {
  const missing = Object.entries(firebaseConfig)
    .filter(([, value]) => typeof value !== 'string' || value.trim() === '')
    .map(([key]) => key);
  if (missing.length) {
    throw new Error(`Firebase configuration is incomplete. Set the required VITE_FIREBASE_* variables (${missing.join(', ')}). Values are not displayed.`);
  }
}

const existingApp = getApps().find(item => item.name === '[DEFAULT]');
const app = existingApp ?? initializeApp(firebaseConfig);
if (existingApp) {
  const existingOptions = app.options as unknown as Record<string, unknown>;
  const mismatch = Object.entries(firebaseConfig).some(([key, value]) => existingOptions[key] !== value);
  if (mismatch) {
    throw new Error('Firebase was already initialized with a different configuration. Restart the Vite development server after changing Firebase mode.');
  }
}

export const auth = getAuth(app);
export const db = getFirestore(app);

if (emulatorMode && authEndpoint && firestoreEndpoint) {
  // Vite HMR can re-evaluate this module while preserving Firebase app objects.
  // Keep a browser-global guard so each SDK connection function runs once.
  type EmulatorConnectionState = typeof globalThis & {
    __medicareEmulatorConnections?: Set<string>;
  };
  const state = globalThis as EmulatorConnectionState;
  const connectionKey = `${app.name}:${authEndpoint.host}:${authEndpoint.port}:${firestoreEndpoint.host}:${firestoreEndpoint.port}`;
  state.__medicareEmulatorConnections ??= new Set<string>();
  if (!state.__medicareEmulatorConnections.has(connectionKey)) {
    connectAuthEmulator(auth, `http://${authEndpoint.host}:${authEndpoint.port}`, { disableWarnings: true });
    connectFirestoreEmulator(db, firestoreEndpoint.host, firestoreEndpoint.port);
    state.__medicareEmulatorConnections.add(connectionKey);
  }
}
