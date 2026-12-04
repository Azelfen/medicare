# Staff account provisioning on Firebase Spark

Staff sign-in identities are managed manually in Firebase Console. Staff profiles use the existing `users/{uid}` collection and are created and maintained by an authenticated Admin in the Admin Portal. Firestore Security Rules remain the authorization boundary. This workflow uses no Staff provisioning CLI, service-account key, Cloud Function, or paid integration.

The earlier local Staff Auth CLI remains in the repository for its Emulator regression suite, but it is not the approved account-provisioning workflow. Do not use its project target or configure a service-account key or IAM role for Staff provisioning.

## Create and activate a Staff account

Follow this order for each Staff member:

1. In Firebase Console, open **Authentication → Users** and create the account using the Staff member's email address.
2. Immediately use that account's individual **Disable account** action. Do not share its initial password or send password setup instructions yet.
3. Copy the Firebase Authentication UID from the account row/details.
4. In the Admin Portal, open **Staff Management → Add Staff profile**. Enter the exact UID, name, email, contact number if available, and assigned active branch. The portal generates the profile's provisioning ID. It creates `users/{uid}` with `role: "staff"`, `active: false`, and `provisioningStatus: "pending"`.
5. Review the saved Staff details, especially the UID, email, and branch assignment. Keep the profile inactive if anything is incorrect.
6. In Firebase Console, use the account's individual **Enable account** action.
7. Return to the Admin Portal and choose **Activate profile**. Confirm the account was enabled in Firebase Console and the profile and active branch were reviewed. The portal marks the profile active and complete.

Do not give the Staff member sign-in or password-reset instructions until the account and profile have been reviewed. Use the normal Firebase Auth password-reset flow to let them set their password. Never send passwords in chat or store them in the project.

## Access and recovery

- Firestore permits Staff data access only when the signed-in UID has a Staff profile with `active: true`, `provisioningStatus: "complete"`, and an assigned branch that exists and is active. Pending and inactive profiles remain denied, including while the Auth account is enabled.
- Firestore rules cannot check whether an Auth account is disabled. Keep new Auth accounts disabled until the profile review is complete. The Admin Portal confirmation is an operator checkpoint; it cannot independently verify the Console's Auth enabled state.
- If setup stops before profile activation, leave the account disabled and the profile inactive/pending. Correct or finish the profile through the Admin Portal before enabling the account.
- If the Auth account was enabled too early, keep the profile inactive. Firestore rules continue to deny Staff data access until an Admin completes and activates it.
- For deactivation, first choose **Deactivate profile** in the Admin Portal. This immediately blocks subsequent Staff Firestore requests. Then disable the Auth account using its individual Firebase Console action. If the Console step is delayed or fails, keep the profile inactive and retry it.
- For a branch transfer, update the assignment in the Admin Portal. Firestore rules apply the new branch scope on subsequent requests. Confirm the destination branch is active.
- Cross-service changes are not atomic. If state is uncertain, keep the Firestore profile inactive until an Admin has reviewed both sides.

## Security and project boundaries

- Public patient registration remains unchanged and creates Patient profiles only. Do not enable a Staff self-registration path or change the project's global sign-up behavior as part of manual Staff provisioning.
- The Admin Portal can create and update only Staff profiles through the existing Admin-authorized Firestore rules. It does not create or enable Authentication accounts.
- No Firestore collection or rules change is required for this workflow. The local `firestore.rules` file is not deployed by this procedure.
- The person using Firebase Console must already have appropriately protected project access. Authentication console privileges are separate from the Admin role inside the MediCare website.
- Keep any existing service-account credentials private and out of the browser, repository, logs, and chat. This Staff workflow does not use them.
