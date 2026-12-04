# Local Emulator presentation

Use this workflow only for local UI testing. It uses the Firebase Auth and Firestore Emulators with project ID `demo-medicare`; the browser Firebase client does not read the root Web App configuration in this mode.

## Start

From the project root, run:

```powershell
npm.cmd run presentation:emulator
```

The command starts only Auth and Firestore on `127.0.0.1:9199` and `127.0.0.1:8085`, writes a fresh set of fixtures after refusing any existing fixture IDs, then starts Vite on `127.0.0.1:4599`. The process remains open while you test. Stop it with Ctrl+C. Do not use `npm run dev` for this fixture session; use the guarded command above.

If the Emulators are already running, start only the guarded Vite server with:

```powershell
npm.cmd run dev:emulator
```

It checks both local ports before starting. It refuses to start if either Emulator is unavailable.

## Local fixture accounts

All fixture accounts use the local-only password printed by the seeder. They are created in the Auth Emulator and are marked email-verified so login works without email delivery.

| Role | Email |
| --- | --- |
| Admin | `admin.presentation@example.invalid` |
| Staff, Branch A | `staff.a.presentation@example.invalid` |
| Staff, Branch B | `staff.b.presentation@example.invalid` |
| Patient | `patient.presentation@example.invalid` |

Open `http://127.0.0.1:4599`. Patient sign-in is at `/login`, Admin at `/admin/login`, and Staff at `/staff/login`.

## Isolation and data behavior

- Emulator mode is opt-in and development-only. Production builds reject the Emulator flag.
- Emulator mode uses an embedded demo-only Firebase identity (`demo-medicare`) and requires exact loopback hosts and ports. The root `.env` Web App values are ignored.
- No service-account file or credentials are required.
- The fixture seeder checks every Auth UID and Firestore path before writing. It refuses to overwrite any existing fixture identifier and never deletes records.
- The fixtures include two active branches, two branch-scoped Staff accounts, one Admin, one Patient, three doctors with structured weekly availability, two services with branch assignments, and explicit operating schedules. It creates no appointments, reservations, legacy service copies, or historical closure indexes.
- If any fixture IDs already exist, review and reuse them or request a fresh Emulator setup. Do not clear or export/import existing Emulator data as part of this workflow.

Google OAuth popup behavior is not emulated by the current fixture/test flow. Email verification is bypassed only for these presentation accounts; patient registration and email-delivery behavior need separate Auth Emulator verification.
