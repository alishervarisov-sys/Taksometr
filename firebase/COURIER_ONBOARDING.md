# Courier SMS login and application review

Backend, rules/indexes and the hosted admin panel were deployed on 2026-10-16.
SMS registration is enabled. Android 1.10.13 (versionCode 35) was published on
2026-10-16 with the new SMS login and registration screens. Its signing certificate
matches 1.10.12, allowing an in-place update. Earlier APKs and desktop installers
remain available. Download: https://zakitaksometr.web.app/downloads/ZaKi-Taksometr-v1.10.13-release-SIGNED.apk
No real SMS is sent by the automated tests or deployment verification.

## Current production state

- 28 affected/new Functions are ACTIVE; application index is READY.
- Hosted admin: `https://zakitaksometr.web.app`, bundle `index-Dg3qMT_n.js`.
- Existing reviewer: `alishervarisov@gmail.com`, using its existing Google account.
  The normal super-admin login/password and role were not modified. In a browser,
  open Couriers and choose “Войти через Google” in the applications section.
- Runtime initialized, SMS enabled, send budget 200/day. Fifteen valid unique
  legacy phone numbers are bound to their existing courier IDs. One of sixteen
  courier profiles has an invalid/missing number and retains password login.
- The user separately approved only `iam.serviceAccounts.signBlob` on the runtime
  service account itself. Custom role: `projects/auva-70253/roles/courierSmsTokenSigner`.
  The broad IAM Service Account Token Creator role was not granted.
- Production probes confirmed private-rule and unauthenticated callable denials;
  malformed SMS inputs were rejected without sending SMS. Actual browser Google
  login, real SMS/token issuance and camera/gallery still need device verification.
- HTML/JS raw hashes match staging. All nine previous APK/installer file hashes
  match the previous published Hosting manifest, and download links return HTTP 200.
- Operator scripts and reports are in ignored `.release/courier-onboarding-2026-10-16/`.

## Flow and compatibility

- `LoginScreen` offers SMS login alongside the existing login/password form.
- SMS uses the existing Payom.tj `sendSms` integration and its server environment
  variables. Firebase Phone Auth is **not** used; Firebase custom tokens establish
  the verified session after our server checks the Payom-delivered code.
- Existing courier numbers are matched only through a private, audited phone
  index. The Firebase UID equals the existing `users` document ID. Passwords,
  order history, balances, commission settings and ratings are unchanged.
- Applicants receive a private `courierAuthAccounts` record, never a working
  `users` document. Draft photos survive application restarts. Unsaved text is
  retained by the ViewModel across Activity recreation; a process restart before
  submission requires entering that text again.
- Three JPEGs (passport front/back, scooter) are uploaded independently, each
  at most 300 KiB. Android bounds input size, resizes, rotates and re-encodes the
  image, stripping EXIF. Gallery and camera use the system pickers. Files are
  temporary app-cache files; no broad storage permission is required.
- Photos are private documents under `courierApplications/{uid}/photos/{kind}`.
  There are no public download URLs. Metadata alone is stored on the application.
- Submission freezes the form/photos. Rejection requires a reason and permits
  corrections and resubmission. Approval creates one courier with zero balance,
  off shift. It does not invent login credentials for the new SMS-only account.
- The courier refreshes the decision using “Проверить решение”. Approval does
  not itself send another SMS. Courier services/normal login preferences are set
  only after approval. Admission and shift endpoints also check approval.
- Admin Couriers includes applications, full-size document viewing, a status
  filter and pagination. Review uses revision checks; concurrent opposite decisions
  cannot both commit. Retries of the same committed decision are idempotent.
- SMS-created couriers are blocked/edited through `manageRegisteredCourier`.
  Their documents stay in the approved application, and deletion uses blocking to
  preserve their identity/history. Phone changes and duplicate resolution use
  `bindCourierLoginPhone`; public legacy phone edits never create a verified binding.

## Protected reviewer access

The legacy panel stores `adminId` locally and does not establish a trusted
Firebase session. It cannot authorize access to new passport photographs.

Use a Firebase Authentication account for each person who reviews applications.
Existing **Google** accounts can use “Войти через Google” in the hosted admin panel.
For **Email/Password**, enable that provider and create the user in Firebase
Console with a new password; do not reuse credentials embedded in legacy client
code. The reviewer UID must not equal any courier document ID. The hosted admin
domain must be listed in Firebase Authentication authorized domains. Google popup
login should be completed in a normal browser if an embedded WebView blocks it.

Only server-owned `courierReviewAdmins/{firebaseUid}.enabled == true` grants
review access. Browser `adminId`, `users.role` and caller-supplied IDs never grant
that access. In the Couriers page, sign into the “Заявки новых курьеров” section
with this protected account (Google or email/password). Normal panel logout also closes this session.
Once SMS registration is enabled, manually creating a courier through the panel
also requires this protected session, preventing the legacy create endpoint from
bypassing the application review process.

Existing legacy authentication/rules outside this flow remain a separate
security migration: older `users` documents still have their historical public
credential/read/write contract. This change does not claim to secure every
pre-existing endpoint or restrict all existing order reads. New applications,
their passport photographs, OTPs, bindings and reviewer permissions have no direct
client read/write access. Do not put new document URLs or secrets on `users`.

## Rollout (explicit production authorization required)

1. Build Functions and run the emulator/React/Android checks below.
2. Deploy new onboarding Functions, `createCourier`, `updateCourierCredentials`,
   the changed delivery admission Functions using `reserveCourierWork`,
   `setCourierShift`, and affected Smart Dispatch Functions. Deploy Firestore
   rules and indexes with them; wait for the application-list index to be READY.
   Keep `courierAuthConfig/runtime.enabled` absent/false during preparation.
3. Confirm Payom credentials/balance/sender support and that the Functions runtime
   can mint Firebase custom tokens (Firebase Auth enabled and IAM signing
   permissions such as `iam.serviceAccounts.signBlob` when required). Never
   generate or ship a service-account key to an app.
4. Create the protected reviewer account described above. Using an authorized
   Admin SDK environment, audit existing phones without writing:

   ```powershell
   cd firebase/functions
   npm run build
   node lib/courier-onboarding-setup.js --project auva-70253
   ```

   Output contains counts only. Check existing numbers belong to their couriers.
   Missing/invalid numbers keep password login. Duplicate numbers are blocked
   from SMS login until a reviewer explicitly resolves the owner.
5. When the audit is accepted, run the same tool with the protected Firebase UID:

   ```powershell
   node lib/courier-onboarding-setup.js --project auva-70253 --reviewer-uid REVIEWER_FIREBASE_UID --apply
   ```

   This creates private phone bindings/reviewer permission and enables SMS last.
   It does not modify legacy courier profiles, passwords or Firebase Auth users.
   It refuses an already-completed rollout or an unrelated populated index. If a
   batch fails, SMS remains disabled; the same command resumes only when the phone
   snapshot and reviewer UID still match the original setup. If they changed,
   inspect the partial index with an authorized operator; never reset active bindings.
6. Publish the new admin panel and distribute the updated Android app using the
   existing release/signing process. Existing APKs retain their old password flow;
   the new SMS/registration screens require the updated app.
7. Verify on real phones with relevant Tajik operators: SMS delivery, camera and
   gallery (including rotated images), readable passport text, restart while
   awaiting review, rejection/resubmission, concurrent administrators, approval,
   blocked users, and an old courier's unchanged balance/history under both login
   methods. These device/transport checks are not simulated by unit tests.

To pause further SMS sends, set private runtime `enabled` to false. Applicants can
still read their state and reviewers can finish pending reviews. Legacy password
login continues. Default budget is 200 SMS/day; configure `smsDailyLimit` in the
private runtime document (hard ceiling 5000). Per-number: 60-second resend delay,
5 sends/hour, code expires after 5 minutes, 5 wrong attempts lock verification and
resends for 15 minutes. IP sends/verifications are also limited. Failed sends
consume budget and never produce an accepted challenge. Expired codes are rejected
even before Firestore TTL removes their records.

## Verification

From `firebase/functions`:

```powershell
npm run test:onboarding:emulator
npm run test:acceptance:emulator
npm run test:dispatch
```

Onboarding tests require the isolated `demo-zaki-onboarding` emulator, inject a
fake SMS transport/token signer, and include actual Firestore rules checks.
They cover expiry, replay, send races/failure, brute-force locking, duplicate and
mutable legacy numbers, identity preservation, document privacy, review conflicts,
rejection/resubmission, blocking and admission before/after approval.

From `admin-panel`:

```powershell
npm run test:courier-applications
npm run build -- --outDir ../.verification/onboarding-admin
```

React checks render the real moderation component, substituting transport and
visual widgets. They cover auth gating, required rejection reasons, revision
conflicts, approval refresh and a private-photo response arriving after logout.

From `android`:

```powershell
.\gradlew.bat testDebugUnitTest assembleDebug lintDebug
```
