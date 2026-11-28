# Swans Travel Driver Academy

React + TypeScript + Vite training portal scaffold. The course seed is based on the supplied 26-slide Swans Travel Coach Driver Training Course. This is company induction/refresher material, not approved Driver CPC training.

## Run locally
1. Run `npm install`, then `npm run dev`.
2. Copy `.env.example` to `.env.local` and add the web app configuration from the dedicated Firebase project.

## Firebase setup
Create a new Firebase project with project ID `swans-driver-academy`. Enable Email/Password Authentication, Firestore and Storage. Register a Web App and copy its config into `.env.local`. Publish `firestore.rules` from the Firebase console. Do not reuse credentials or projects from Swans Ops Command Centre or Swans Accident Management.

## Manager and driver account setup (Spark plan)
Use only the dedicated `swans-driver-academy` Firebase project. Keep public sign-up disabled; there is no client-side manager account creation and no Cloud Functions deployment.

Create the first manager in Firebase Authentication, then create `users/{uid}` in Firestore with `{ name, email, role: "admin", depot, active: true }`. After the server setup below is complete, managers can create new drivers from **Back office → Driver register → Add new driver**, or select **Create login** for an existing register entry. The portal creates the Auth account and its matching driver profile together, generates the username from the driver's name, and shows a one-time temporary password. The driver must change it at first sign-in. Existing accounts created outside the portal can still be connected with **Link existing login**.

The manager **Driver logins** screen can set a temporary password for an active, linked driver. The app's Vercel server route verifies the manager's Firebase sign-in and active `admin`/`manager` Firestore profile, then verifies that the target Auth account, active driver profile, driver register record, UID, and generated username email all match. It forces a password change at the driver's next sign-in, revokes existing refresh tokens, and attempts a password-reset audit entry without recording the password. Assessors do not have password-reset permission. Temporary passwords are shown once, so pass them to the driver privately.

This remains compatible with Firebase Spark because the trusted server work runs as Vercel server functions, not Firebase Cloud Functions. Configure `FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON` as an encrypted server-only Vercel environment secret for the dedicated `swans-driver-academy` project. It must never use a `VITE_` prefix. The service account needs Firebase Authentication Admin and Firestore data read/write access in this project only (for example, `roles/datastore.user`) to create profiles, save course results and suspend accounts. Grant the minimum required roles only in `swans-driver-academy`. Redeploy Vercel after changing the secret or its permissions.

The portal's **Suspend access** action disables a driver's Auth account, revokes refresh tokens, and sets the account inactive. Training records and allocations are retained. **Reactivate** restores access to the same account and history. Course lesson progress and final assessment results are written to Firestore by the trusted server; the server checks the driver's active status, course assignment, lesson completion and assessment answers before recording a pass. Publish the updated `firestore.rules`, which blocks client-created profiles, direct client edits to final training records and deletes of retained driver/training records.

## Included
- Six original course modules and their lesson content
- Scenario-based interactions and knowledge checks
- Local preview progress when Firebase is not configured
- Firebase email/password sign-in
- Manager workflow to link pre-provisioned driver accounts, allocate training and review progress
- Manager workflow to provision driver accounts, suspend/reactivate access and retain training records
- Server-verified, account-linked course progress and assessment results
- Manager workflow to reset active linked drivers' passwords through a secured Vercel API
- Firestore rules that block client-created user profiles and validate driver-account links

## Before operational use
Confirm the manager and driver profiles in Firebase Console are correct, configure Storage rules if Storage is used, validate all training against current Swans procedures and fleet, and complete user acceptance testing. Practical assessment and manager sign-off remain separate from online quiz completion.

