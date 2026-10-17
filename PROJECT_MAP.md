# ZaKi Taksometr — project map

Last verified against the source tree: 2026-09-20.

This file is an index, not a full specification. Its purpose is to let an AI or
developer jump directly to the relevant code without loading the whole project.

## 1. System at a glance

ZaKi Taksometr is a Firebase-backed delivery and taxi ecosystem:

```text
Android courier app ─┐
React admin panel ───┼── Firestore + callable/HTTP Cloud Functions
Windows admin app ───┘                 │
                                      ├── FCM notifications
                                      ├── GPS/route tracking
                                      ├── Telegram reports/taxi bot
                                      └── hosted tracking/admin pages
```

Primary technologies:

| Area | Stack | Main directory |
|---|---|---|
| Courier mobile app | Kotlin, Jetpack Compose, Hilt, Room, WorkManager | `android/` |
| Admin web app | React 18, TypeScript, Vite, MUI, Firebase Web SDK | `admin-panel/` |
| Backend | Firebase Functions v1, TypeScript, Node 22 | `firebase/functions/` |
| Database/security | Cloud Firestore rules and indexes | `firebase/` |
| Windows admin | C#, WPF, WebView2, SQLite, .NET 9 | `windows/ZaKi.Dispatcher/` |
| macOS packaging | Electron wrapper scripts | `macos/` |

Firebase project referenced by current configuration: `auva-70253`.

## 2. Fast routing: task → files

| Task | Start here | Usually also inspect |
|---|---|---|
| Android login/session | `presentation/auth/AuthViewModel.kt` | `data/repository/AuthRepositoryImpl.kt`, `domain/repository/AuthRepository.kt` |
| Courier SMS login / application review | Android `presentation/auth/CourierRegistrationScreen.kt`, `CourierRegistrationViewModel.kt` | backend `courier-onboarding.ts`, admin `components/CourierApplications.tsx`, `firebase/COURIER_ONBOARDING.md` |
| Android navigation/startup | `presentation/MainActivity.kt` | `presentation/navigation/NavGraph.kt`, `Screen.kt`, `ZaKiApp.kt` |
| Courier home/pending orders | `presentation/home/HomeViewModel.kt` | `HomeScreen.kt`, `PendingOrdersMapScreen.kt`, `DeliveryRepositoryImpl.kt` |
| Active delivery/meter | `presentation/delivery/ActiveDeliveryViewModel.kt` | `ActiveDeliveryScreen.kt`, `LocationTrackingService.kt`, `DeliveryRepositoryImpl.kt` |
| Complete/cancel delivery | `presentation/delivery/DeliveryCompleteViewModel.kt` | `CompletionSyncWorker.kt`, backend `completeDelivery`/`cancelDelivery` |
| Optional proof of delivery | admin `pages/Deliveries.tsx`, Android `presentation/delivery/DeliveryCompletionDialog.kt` | `ActiveDeliveryViewModel.kt`, `DeliveryRepositoryImpl.kt`, backend `delivery-confirmation.ts`, `completeDelivery`, `firebase/firestore.rules` |
| Background GPS | `service/LocationTrackingService.kt` | `LocationRepositoryImpl.kt`, `RouteSyncWorker.kt`, `util/Constants.kt` |
| Shift tracking | `service/ShiftTrackingService.kt` | `BootReceiver.kt`, `courier_tracks` rules/indexes |
| Offline synchronization | `service/*SyncWorker.kt` | `data/local/dao/`, `data/local/entity/`, `ZaKiDatabase.kt` |
| Android data models | `domain/model/` | matching Room entities and backend documents |
| Android dependency injection | `di/AppModule.kt` | repository interfaces/implementations |
| Admin route or page | `admin-panel/src/App.tsx` | `components/Layout.tsx`, relevant `pages/*.tsx` |
| Admin Firebase setup | `admin-panel/src/firebase.ts` | page-level Firestore/Functions calls |
| Delivery backend | `firebase/functions/src/index.ts` | search exact exported function name; then rules/indexes |
| Smart Dispatch | `firebase/functions/src/dispatch/dispatch-service.ts` | `config-service.ts`, `candidate-search-service.ts`, `routes-api-service.ts`, `hungarian-assignment-service.ts` |
| Taxi orders/bot | `firebase/functions/src/taxi.ts` | `admin-panel/src/pages/Taxi.tsx` |
| Taxi-driver moderation | `firebase/functions/src/taxiDrivers.ts` | `admin-panel/src/pages/TaxiDrivers.tsx` |
| Firestore permissions | `firebase/firestore.rules` | callers in Android/admin/Functions and `firestore.indexes.json` |
| Windows shell/login/sync | `windows/ZaKi.Dispatcher/App.xaml.cs` | `LoginWindow*`, `FullAdminWindow*`, `Services/`, `Data/LocalDatabase.cs` |
| Embedded admin in Windows | `Services/EmbeddedWebAdmin.cs` | `Assets/webadmin.zip`; source remains `admin-panel/src/` |
| Version enforcement | `presentation/version/AppVersionViewModel.kt` | `settings/appVersion`, backend `setMinAppVersion`, admin `AppVersions.tsx` |
| Commission/balance | Android `profile/OperationsScreen.kt` | admin `Commission.tsx`, backend functions containing `Commission`, `Balance`, or `Transaction` |
| Courier top-up requests / low balance | Android `profile/ProfileViewModel.kt`, `ProfileScreen.kt` | `util/BalanceNotification.kt`, `service/ZaKiFirebaseMessagingService.kt`, backend `balance-service.ts`, admin `components/BalanceRequests.tsx` |
| Admin browser push | `admin-panel/src/adminPush.ts` | `admin-panel/public/firebase-messaging-sw.js`, backend `admin-push.ts`, `settings/webPush` |
| Release/deployment | `DEPLOY_INSTRUCTIONS.md` | current Gradle/package/csproj config; never deploy implicitly |

All Android paths in this table are relative to:
`android/app/src/main/java/com/zaki/taksometr/`.

## 3. Android application

### Entry points and architecture

- Application: `ZaKiApp.kt`
- Activity: `presentation/MainActivity.kt`
- Navigation: `presentation/navigation/NavGraph.kt`, `Screen.kt`
- Manifest/services/permissions: `android/app/src/main/AndroidManifest.xml`
- Build/version/dependencies: `android/app/build.gradle.kts`
- Google Play preparation: `android/play/README.md` (listing, Data safety,
  published public pages, device checks and verification status). Build with API 36,
  AGP 8.10.1 / Gradle 8.11.1. `:app:bundleRelease` produces an unsigned AAB unless
  signing is explicitly configured. Public legal URLs use Gradle properties
  `PRIVACY_POLICY_URL` / `ACCOUNT_DELETION_URL` in `android/gradle.properties`.
  Legal/support pages are deployed on isolated Hosting site `auva-70253-courier`;
  source: `android/play/*.html`, staging: `android/tools/prepare_play_site.py`,
  config: `firebase/play-site/firebase.json` (existing admin Hosting unchanged).
  `android/tools/sign_play_bundle.py` uses an ignored separate Play upload key;
  old sideload APKs retain their Android Debug certificate. See
  `android/play/console-status.md` for the created app ID and blocked Console access.
  `UpdateRequiredScreen` opens this package's Google Play listing for updates,
  ignoring legacy server APK URLs; publish the app before raising minVersionCode.
- Privacy entry points: `presentation/components/PrivacyActions.kt` on login,
  registration and profile. Home explains location before permission requests;
  `TrackingController.isNeeded` and `LocationRepositoryImpl` require locally
  recorded disclosure consent before live collection, including login refresh.
  `android/tools/verify_play_bundle.py` audits AAB ZIP/64-bit ELF alignment.
- Play listing artwork: `android/play/listing/README.md`, `listing/screenshots.json`,
  `graphics/*.svg`, real captures in `android/play/screenshots/`. Export via
  `node android/tools/build_play_graphics.mjs` (sharp; optional `ZAKI_SHARP_MODULE`).
  Current upload kit: `.release/google-play-store-listing-2026-10-17/`, with
  RGBA 512 icon, RGB 1024x500 banner and six framed 1080x1920 phone captures.
- Constants and Firestore names: `util/Constants.kt`
- DI bindings: `di/AppModule.kt`
- Room database: `data/local/ZaKiDatabase.kt`

The practical dependency direction is:

```text
Compose Screen → ViewModel → domain repository interface
                              ↓
                     data repository implementation
                       ↙ Room       ↘ Firebase/Functions
```

There is no current `domain/usecase/` layer despite older README text. Some
ViewModels also access Firestore directly, so search the ViewModel as well as the
repository when tracing a feature.

### Screen routes

`Screen.kt` defines: `auth`, `admin_panel`, `home`, `pending_orders_map`,
`active_delivery`, `delivery_complete/{deliveryId}`, `profile`, `daily_stats`,
`operations`, `courier_notifications`, `history`,
`delivery_detail/{deliveryId}`, and `delivery_chain`.
The `profile/top-up` route opens the profile's top-up form directly from a
system notification action or the courier inbox.

Note: a `delivery_chain` route and backend/domain code exist, but the current
source tree has no `presentation/deliverychain/` screen. Verify current behavior
before relying on the older delivery-chain documentation.

### Data and background work

- Domain models: `domain/model/`
- Repository contracts: `domain/repository/`
- Firebase/Room implementations: `data/repository/`
- Room entities and DAOs: `data/local/entity/`, `data/local/dao/`
- Delivery GPS: `service/LocationTrackingService.kt`
- Pickup arrival: `util/PickupArrivalPolicy.kt`; service and active-delivery UI
  share live fixes independently of recorded meter points. Fixes expire after
  30 seconds; accuracy must be <= 100 m and its circle must fit inside 200 m.
  The meter retains its stricter accuracy/movement filter.
- Whole-shift breadcrumbs: `service/ShiftTrackingService.kt`
- Retry/offline work: `CompletionSyncWorker.kt`, `OperationSyncWorker.kt`,
  `RouteSyncWorker.kt`
- Active order status: `DeliveryRepositoryImpl.getActiveDeliveries` shares
  per-document Firestore subscriptions across screens and the foreground tracker.
  `data/repository/ActiveDeliveryStatusSync.kt` applies authoritative terminal,
  missing and reassigned states to Room and selects a remaining active order.
  Cached/missing offline snapshots cannot remove pending creations. Cancellation
  push also reconciles status; the tracker stops or switches with the Room list.
  `ADMIN_DELIVERY_CANCELLED` uses data-only FCM via `sendCourierNotification`
  and `retryCourierNotifications`; both Functions were deployed on 2026-10-16
  and verified ACTIVE. Android changes passed all 32 JVM tests, assembleDebug
  and lintDebug; they are included in published APK 1.10.12 (versionCode 34).
  Couriers need this Android update for full cancellation reconciliation.
- Push messages: `ZaKiFirebaseMessagingService.kt`
- Device restart recovery: `BootReceiver.kt`
- Tracking startup/recovery: `service/TrackingController.kt`, `TrackingStartPolicy.kt`;
  checks visible Activity/background access, handles Android foreground-service
  refusals, and resumes deferred starts on Activity resume. Push refreshes only
  an existing delivery tracker. `presentation/components/TrackingRecoveryNotice.kt`
  explains optional background location access for reboot recovery.
- Home-screen widget: `widget/TaksometrWidgetProvider.kt`
- Accepted courier orders: `presentation/home/AcceptedOrderCard.kt`; Home shows
  each active delivery above new offers. Opening a paused order uses the existing
  meter handoff before navigation; Home refreshes the current selection on resume.
  The active-delivery screen no longer shows a second-order resume banner;
  accepted-order cards hide the destination row when no address or map point is set.
  Returning from a delivery to Home only navigates: it preserves the current
  order, pause state and running waiting timer. Pausing and meter handoff require
  the courier's explicit action.
  New offers remain visible at capacity, with acceptance disabled and a completion hint.

Important values in `Constants.kt`: delivery location every 3 seconds, shift
location every 25 seconds, 30-day track retention, 200 m pickup-arrival radius,
and at most 2 concurrent in-progress deliveries.

## 4. Admin web application

Entry chain:

```text
src/main.tsx → src/App.tsx → components/Layout.tsx → pages/*.tsx
```

Authentication state is currently stored in browser `localStorage` by
`App.tsx`. Firestore and callable Function access is mostly implemented directly
inside each page, so for a page-specific task begin with that single page.

Active routes/pages:

- `/` → `Dashboard.tsx`
- `/couriers` → `Couriers.tsx`
  SMS applications are in `components/CourierApplications.tsx`: private reviewer
  Firebase Auth session, documents, approve/reject/reason, revision checks and
  explicit phone binding for old accounts. Legacy panel adminId does not grant
  document access. Published on 2026-10-16 with Google reviewer sign-in,
  web bundle `index-Dg3qMT_n.js`; Android and desktop installers were not updated.
  Clicking a courier row opens `components/CourierDetailsDialog.tsx`: live profile,
  photos/documents, lifetime delivery totals by status and recent orders.
  Published to `https://zakitaksometr.web.app` on 2026-10-07 (Hosting only).
- `/winner` → `Winner.tsx`
- `/tariffs` → `Tariffs.tsx`
- `/deliveries` → `Deliveries.tsx`
  Order creation lives in `components/CreateOrderDialog.tsx`: draft input state
  is isolated from the deliveries table, and its memoized map updates only when
  map inputs change. Shared saved address corrections are in
  `utils/orderAddressPoints.ts`; phone/address suggestions use `OrderAutocomplete.tsx`.
  Autocomplete text is local to each field; `CreateOrderDialog` keeps the latest
  text in refs for submission/map picks, avoiding form-wide renders per key.
  `utils/latestSuggestionSearch.ts` cancels superseded searches (400 ms debounce,
  4 s deadline); `utils/orderSuggestionQuery.ts` uses rule-checked Firestore REST
  projections to exclude large route fields and avoid per-prefix IndexedDB work.
  Published to `https://zakitaksometr.web.app` on 2026-10-10 (Hosting only), bundle
  `index-Ccvsw7ph.js`. React regression checks and the production build passed;
  all four projected Firestore queries returned HTTP 200. Published HTML matched
  staging, and the bundle/Windows installer returned HTTP 200. Browser timing
  on the affected device is still unmeasured.
- `/smart-dispatch` → `SmartDispatch.tsx` (live offer/response audit and configuration)
- `/clients` → `Clients.tsx`
  Internal client profiles and completed/cancelled delivery/taxi annotations use
  `components/Crm.tsx`, shared by Clients, Deliveries and Taxi. The profile keeps
  a display name, color, dispatcher notes, tags, saved addresses and written
  individual terms (terms do not automatically change prices). Phone keys unify
  local nine-digit and +992 formats. Metadata is loaded through admin callables,
  stays in memory, refreshes every 30 seconds and uses revision checks on saves.
- `/dispatcher-requests` → `DispatcherRequests.tsx`
  Header/sidebar badges show open requests; dispatchers open the linked delivery
  and answer/resolve it. Browser push uses the existing admin session/token setup.
- `/map` → `MapView.tsx`
- `/tracking` → `Tracking.tsx`
- `/statistics` → `Statistics.tsx`
- `/analytics` → `Analytics.tsx`
- `/commission` → `Commission.tsx`
- `/credentials` → `Credentials.tsx`
- `/admins` → `Admins.tsx` (SUPER_ADMIN only)
- `/telegram-report` → `TelegramReport.tsx`
- `/taxi` → `Taxi.tsx`
- `/taxi-drivers` → `TaxiDrivers.tsx`
- `/app-versions` → `AppVersions.tsx`

The delivery-chain admin route is removed in the current `App.tsx`.

Generated copies of the admin build live in `firebase/hosting/`, top-level
`hosting/`, Android assets, and the Windows embedded ZIP. Do not hand-edit them.

## 5. Firebase backend

### Configuration

- Project/deploy layout: `firebase/firebase.json`
- Security rules: `firebase/firestore.rules`
- Composite indexes: `firebase/firestore.indexes.json`
- Main functions: `firebase/functions/src/index.ts`
- Taxi bot/orders: `firebase/functions/src/taxi.ts`
- Taxi-driver administration: `firebase/functions/src/taxiDrivers.ts`

`index.ts` is large. Never read it from top to bottom by default. Find a function
with, for example:

```powershell
rg -n "export const completeDelivery|completeDelivery" firebase/functions/src/index.ts
```

Function groups in `index.ts` include delivery lifecycle and marketplace,
courier/admin management, tariff/statistics, commission/balance/transactions,
notifications/location requests, delivery chains, Telegram reports, monthly
winner, Motorol integration, app-version enforcement, and admin sync triggers.

Smart Dispatch lives in `functions/src/dispatch/`. Candidate search and the final
offer transaction exclude balances below 5 somoni, active chains, full capacity
and couriers with a live offer reservation. Road ETA covers all candidates in
chunks of 100 with `TRAFFIC_AWARE`; any incomplete/failed matrix falls back for
the entire search, so road metrics never compete with straight-line estimates.
Confirmed missing routes and road distances over the configured limit are excluded.
`courierWorkLocks` stores one expiring offer token per courier and reserves a
delivery slot across all admission endpoints. Repeated searches/fallbacks cannot
replace an outstanding offer or an accepted order. `offer-expiry-service.ts`
ignores duplicate/stale tasks and checks the actual deadline before reassignment.
`syncSmartDispatchOffer` durably enqueues `expireSmartDispatchOffer` Cloud Tasks
at each offer deadline, releases ended offers and resumes interrupted searches.
`expireSmartDispatchOffers` remains the minute-level safety sweep.
Deploy the updated admission/dispatch Functions plus the new Firestore trigger
and task function together. The runtime service account needs Cloud Tasks enqueue,
service-account use and task-function invoke permissions; see
`https://firebase.google.com/docs/functions/task-functions#iam_permissions`.
Configure `GOOGLE_ROUTES_API_KEY` with Routes API access for road/traffic ETA.
Without it, dispatch explicitly uses the existing geographic fallback. These
changes were deployed on 2026-10-16: the eleven affected admission/dispatch
Functions plus `syncSmartDispatchOffer` and `expireSmartDispatchOffer` are active.
Cloud Tasks is enabled and its queue is RUNNING. A no-op task for a confirmed
nonexistent order completed with HTTP 204 and was removed; no order, SMS or push
was created. Existing runtime permissions already cover enqueue, actAs and invoke;
no IAM policy changes were needed. A production traffic-aware Routes request
returned a valid road route. `settings/smartDispatch.enabled` remains false,
preserving the administrator's existing switch; the timeout remains 20 seconds.
Real courier-device FCM delivery still needs device verification.

The initial 2026-10-16 release uses web bundle `index-w_y6-NGs.js`, also embedded in
Android 1.10.11 (versionCode 33) and Windows 1.3.2. Android's package remains
`com.zaki.taksometr`; its verified signer SHA-256 matches 1.10.9:
`406a5c0a9fd5df9d84d4befde7bb7a777b07de6a16ee6f1684a29db91fb9adf4`.
The retained existing Android Debug key was used; no replacement key was generated.
Android tests/release build and Windows package extraction/SQLite checks passed.
The APK's embedded web bundle matches the staged web bundle by SHA-256.
Android 1.10.11 removes the other-order resume banner inside a delivery and hides
an unset destination in accepted-order cards. All 24 Android JVM tests and the
release build passed; its signer matches 1.10.10 (versionCode 32), supporting
an in-place update. The signed APK was published to Hosting on 2026-10-16.
Downloads are `/downloads/ZaKi-Taksometr-v1.10.11-release-SIGNED.apk`, the updated
`/downloads/ZaKi-Taksometr-latest.apk`, and
`/downloads/ZaKi-Admin-Windows-Setup-1.3.2.exe` on `https://zakitaksometr.web.app`.
Previous download files remain available. Mandatory-upgrade settings were not
changed, and no connected Android device was available for an installation test.
Published HTML, JS, versioned APK, stable APK and Windows installer passed full
SHA-256 comparison against local release files. APK SHA-256 is
`93e859b6d5f0e1b57810985e29871fa577465a67c844bd7129c85ba6da719db4`;
Windows installer SHA-256 is
`8e7642fb431fec65addf18933e7e09adbd90ca50347a81dc320a58603a177155`.
Local build/deploy logs and verification reports live in ignored `.release/`.

Android 1.10.12 (versionCode 34) was published on 2026-10-16 with cancellation
reconciliation and the fix that preserves running waiting when returning from
an order to Home. All 32 JVM tests and `assembleRelease` passed. The package and
signer match 1.10.11 (code 33), supporting an in-place update; device installation
was not tested. Downloads are `/downloads/ZaKi-Taksometr-v1.10.12-release-SIGNED.apk`
and `/downloads/ZaKi-Taksometr-latest.apk` on `https://zakitaksometr.web.app`.
Both published files passed full SHA-256 verification:
`2582eb2b68c601949f74b5bda16b1af866e5dec2d7096e89eff64a4d5354a66c`.
The APK-only Hosting release preserved all other live paths and configuration.
The local signed APK is at the repository root, with copies in
`firebase/hosting/downloads/`; release reports are in `.release/`.

Android 1.10.13 (versionCode 35) was published on 2026-10-16 with SMS login and
courier registration/application screens. All 32 JVM tests, `lintDebug` and
`assembleRelease` passed. Its package and signer match 1.10.12 (code 34), allowing
an in-place update. Downloads are `/downloads/ZaKi-Taksometr-v1.10.13-release-SIGNED.apk`
and `/downloads/ZaKi-Taksometr-latest.apk` on `https://zakitaksometr.web.app`.
The signed APK SHA-256 is
`08c2ec1fd13512ff89d12c564231652858b7d17510e48e5c0b95b71a144f580e`.
Only these APK paths changed in Hosting; all other live paths/configuration were
preserved. Real SMS/token issuance and camera/gallery remain device checks.

`functions/src/courier-capacity.ts` serializes delivery/chain admissions through
server-only `courierWorkLocks/{courierId}` documents. Creating, accepting,
assigning, reassigning or editing an assignment and both chain-start endpoints
check current active deliveries/chains in the same transaction as admission.
The limit remains two deliveries, with chains mutually exclusive with deliveries.
Completion/cancellation needs no counter repair: capacity comes from actual orders.
Delivery creation and lifecycle/assignment fields are Function-only; direct
Firestore updates allow only Android route points and live meter fields
(`route`, `currentSpeedKmh`, `maxSpeedKmh`, `distanceMeters`, `liveCost`).
Offline creation already replays through `createDelivery`. Existing custom
callable identity semantics are unchanged. Deploy the updated admission Functions
and Firestore rules together; client rebuilds are not required for this change.

Optional proof of delivery: `adminCreateMarketplaceDelivery` accepts independent
`requiresRecipientCode` and `requiresDeliveryPhoto` booleans (both default false).
These requirements stay fixed for the order. A six-digit code is generated by
the server and sent to the recipient in the acceptance/assignment SMS and included
in the completion SMS. `completeDelivery` accepts `recipientCode` and
`confirmationPhotoBase64` (resized JPEG, at most 300 KiB). It checks the required
evidence before charging commission and atomically writes completion, balance
and ledger. Invalid codes are blocked for five minutes after five failed attempts.
The publicly readable order contains only requirements and results:
`recipientCodeVerified`, `deliveryPhotoSubmitted`, `deliveryConfirmedAt`.
Codes, attempt counters and JPEG bytes live in server-only `deliveryConfirmations`.
Admins view the photo through `getDeliveryConfirmationPhoto` and resend the code
through `resendDeliveryConfirmationCode` (one attempt per minute). Admin completion
cannot bypass outstanding proof requirements. Existing custom identity semantics
are preserved; this change does not introduce Firebase Auth.
Android Room version 10 preserves these fields through an additive migration.
Orders requiring proof cannot be completed offline; ordinary orders retain their
existing offline completion queue. See `android/DELIVERY_CONFIRMATION_CHECKLIST.md`
for device checks. On 2026-10-03 the nine affected Functions, Firestore rules and
web admin were deployed to `auva-70253` / `https://zakitaksometr.web.app`.
Android release 1.10.9 (versionCode 31) was built and signed on 2026-10-10 at
`ZaKi-Taksometr-v1.10.9-release-SIGNED.apk`. Its signer certificate matches the
existing signed 1.10.8 APK (SHA-256
`406a5c0a9fd5df9d84d4befde7bb7a777b07de6a16ee6f1684a29db91fb9adf4`).
The existing installation uses the local Android Debug certificate; it was
retained for update compatibility. Do not replace it when updating installed
copies. Proof requirements still need the updated app installed on each device.
Real-device camera and SMS delivery checks remain outstanding. Keep local signing
credentials in the ignored `android/keystore.properties`, never in Git or chat.

Balance workflow (`balance-service.ts`): `requestBalanceTopUp` creates at most
one pending request per courier. `reviewBalanceTopUp` approves/rejects it;
approval atomically credits the balance once and records a `TOP_UP` ledger row
with `PAID` or `DEBT`. `notifyCourierLowBalance` emits a single actionable alert
at balance <= 10; any credit clears it, and a later debit can start a new alert.
Courier user documents mirror `pendingTopUpRequestId`, `pendingTopUpAmount`,
`lowBalanceNotificationActive`, `lowBalanceNotificationId`, and
`lowBalanceHandledAt`. Resolved warnings are hidden from the courier inbox.

Admin Web Push (`admin-push.ts`): `getBalanceTopUpRequests` reads pending requests
through a callable (clients have no direct collection access). Browser token
registration uses `registerAdminWebPush`. `notifyAdminsOfTopUpRequest` sends FCM
data messages handled by a native `push` event with `event.waitUntil`, even when
the panel tab is closed. The worker displays notifications before forwarding
the Firebase window message for live refresh, so visible login/tracking pages
cannot consume notifications. It reads the stored admin session after each
worker restart and suppresses messages after logout or account changes.
Each browser must grant notification permission. Configure the PUBLIC
Firebase Web Push key using the header notification dialog as SUPER_ADMIN
(`setAdminWebPushConfig`, `settings/webPush.vapidKey`) or the backend environment
variable `FIREBASE_WEB_PUSH_VAPID_KEY`. Existing custom login/verifyAdmin identity
semantics are unchanged; hardening authentication remains a separate task.
The project Web Push certificate was generated and its public key saved in
`settings/webPush.vapidKey` on 2026-10-02. The messaging client uses the registered
`zakitaksometr` web app (`1:286896671827:web:e3a11735f9298bf3dc0aa6`).
Published on 2026-10-02: the balance workflow's 12 new/updated Functions,
Firestore rules, the `balanceTopUpRequests` index (READY), and the admin panel
at `https://zakitaksometr.web.app`. Production read-only checks confirmed the
public Web Push configuration and pending-request callable. Each administrator
still needs to grant browser notification permission; delivery to a real device
has not been verified. Couriers need the updated Android build for the action.
The native push handler was published on 2026-10-02 after Chrome checks with
all site tabs closed and its worker stopped/restarted. CDP simulated transport;
actual FCM-to-device display still requires confirmation on the admin device.

Taxi exports are re-exported from `index.ts`. `taxi.ts` owns order creation and
the Telegram poller; `taxiDrivers.ts` owns approve/reject/block/broadcast/create.

### Main Firestore contract

Courier onboarding (`functions/src/courier-onboarding.ts`) uses the existing Payom
SMS transport plus Firebase custom tokens. `courierAuthConfig/runtime` gates sends;
private `courierPhoneAccounts` pins old courier IDs after an explicit audit using
`courier-onboarding-setup.ts`. `courierAuthAccounts` identifies verified sessions;
`courierReviewAdmins` grants protected review access. `courierApplications` and
its `photos` subcollection are callable-only; no passport URLs go on new `users`.
`courierOtpChallenges` and `courierOtpLimits` enforce expiry/rates/budget and TTL.
Applicants have no `users` document until approval; approved ones have
`selfRegistered: true`, `onboardingStatus: APPROVED`, zero balance and are off shift.
Their identity/approval fields cannot be edited directly. Legacy password login
is preserved. See `firebase/COURIER_ONBOARDING.md` for reviewer setup, limitations
of the legacy security model, rollout and real-device checks.
Deployed to `auva-70253` on 2026-10-16: all 28 affected/new Functions are ACTIVE,
rules are published and the application index is READY. Runtime SMS is enabled
with a 200/day send budget. Of 16 legacy couriers, 15 valid unique numbers are
privately bound to their existing IDs; one invalid/missing number keeps password
login until corrected by a reviewer. `alishervarisov@gmail.com`'s existing Google
Auth UID is allowlisted for review; its password and legacy SUPER_ADMIN role are
unchanged. Hosting Google authorized domains include both `zakitaksometr` domains.
The runtime received only `iam.serviceAccounts.signBlob` through the custom role
`projects/auva-70253/roles/courierSmsTokenSigner`, bound on its own service account;
the user explicitly approved this narrow IAM change. New HTML/JS raw hashes and
all nine download hashes against the prior Hosting manifest were verified.
Safe production probes reject unauthenticated document/review calls and malformed
SMS inputs. No real SMS was sent. Browser Google sign-in, runtime token issuance
after real SMS, and phone camera/gallery remain device checks. Android 1.10.13
(versionCode 35) now includes the SMS screens; earlier APKs and desktop installers
remain available. Deployment reports/staging are in ignored
`.release/courier-onboarding-2026-10-16/`.

Operations additions (2026-10-10): Functions and Firestore rules/indexes deployed
to `auva-70253`; all three new composite indexes verified `READY`.
Admin Hosting at `https://zakitaksometr.web.app` uses bundle `index-C4ZW82Gi.js`.
Android 1.10.9 and Windows 1.3.1 include the same current panel build.
Release downloads:
`https://zakitaksometr.web.app/downloads/ZaKi-Taksometr-v1.10.9-release-SIGNED.apk`,
stable APK link `https://zakitaksometr.web.app/downloads/ZaKi-Taksometr-latest.apk`,
and `https://zakitaksometr.web.app/downloads/ZaKi-Admin-Windows-Setup-1.3.1.exe`.
Mandatory upgrade settings were not changed. Real-device delivery/FCM checks
remain in `android/OPERATIONS_CHECKLIST.md`.
`functions/src/operations-service.ts` owns `getAdminCrmData`, `saveClientProfile`,
`saveOrderAnnotation`, `createDispatcherRequest`, `getDispatcherRequests`,
`getCourierDispatcherRequests` and `resolveDispatcherRequest`.
`clientProfiles`, `orderAnnotations` and `dispatcherRequests` deny direct client
reads/writes. Notes stay off public order/user documents. Request IDs survive
Android retries; ownership is checked against the delivery's current courier.
Resolve creates one reply in the existing courier notification outbox.
`notifyAdminsOfDispatcherRequest` sends Web Push to `/dispatcher-requests`.
Identity verification follows the existing custom login/verifyAdmin convention;
this feature does not migrate the project's authentication model.

`functions/src/shift-service.ts` owns `setCourierShift`, `getCourierDaySummary`
and `trackCourierShiftChanges`. Sessions are server-only documents under
`users/{courierId}/shiftSessions`; `activeShiftSessionId` and `shiftTrackingSince`
are server-owned user fields. Repeated starts share one open session; admin
changes to `isOnShift` are reconciled without reverting a newer switch.
Android initializes tracking on its first updated home screen, toggles through
the callable and attempts to close the shift on logout (internet required).
`presentation/profile/ShiftSummaryPanel.kt` adds a selectable daily summary to
the existing `DailyStatsScreen` in `ProfileScreen.kt`. Date boundaries use
Asia/Dushanbe and deliveries count by `endTime`. Gross minus recorded commission
is earnings after commission, excluding goods, transfers and top-ups. Summaries
read synced server data; old shift hours are not reconstructed.
`presentation/components/DispatcherContactButton.kt` adds the +992930309100
dialer and persistent request drafts to active/fixed-price/history deliveries.
Deployment requires the new Functions, rules and indexes before distributing
the updated Android app and publishing the admin build.

Search all clients plus rules before changing a field. Important collections:

- `users`: admins, couriers, client linkage, balance, status/location
- `deliveries`: standard and marketplace delivery lifecycle/routes/cost
- `deliveryConfirmations`: server-only recipient codes, retry limits and JPEG proof
- `courierWorkLocks`: server-only serialization of admissions for each courier
- `clientProfiles`, `orderAnnotations`: server-only CRM metadata and colored notes
- `dispatcherRequests`: server-only courier requests and dispatcher replies
- `users/{courierId}/shiftSessions`: server-owned work intervals for day summaries
- `tariffs`: pricing configuration
- `settings`: commission, app version, Telegram/taxi state
- `transactions`: courier commission/balance operations
- `balanceTopUpRequests`: server-only pending/approved/rejected courier top-ups
- `adminPushTokens`: server-only browser FCM token registrations
- `courier_tracks/{courierId}/points`: on-shift breadcrumbs
- `courierNotifications`: durable notification queue/status
- `winner_announcements`: monthly winner announcements
- `delivery_chains`, `chain_delivery_items`: chain workflow
- `taxi_orders`, `taxiDrivers`, `taxiRegistrationSessions`, `taxiAuditLog`:
  taxi flow
- `balanceTransfers`, `courierAssignments`, `deliveryEditHistory`: audit/workflow
- `deliveries/{deliveryId}/dispatchHistory`: Smart Dispatch candidate and offer audit trail
- `_syncChanges`: Windows/admin synchronization feed

The exact deployed schema is implicit in source code and rules; there is no
single schema file. Treat server-side validation and rules as part of the model.

## 6. Windows and macOS wrappers

Windows source is `windows/ZaKi.Dispatcher/`:

- `App.xaml.cs`: process/application startup
- `LoginWindow.xaml(.cs)`: login
- `FullAdminWindow.xaml(.cs)`: main WebView-based admin shell
- `MainWindow.xaml(.cs)`: alternate/legacy window; verify callers before editing
- `Services/FirebaseRestClient.cs`: Firebase REST access
- `Services/SyncService.cs`: sync logic
- `Services/EmbeddedWebAdmin.cs`: extracts/serves embedded web admin
- `Services/WindowsBalanceNotifications.cs`: native Windows toasts and 15-second
  polling of `getBalanceTopUpRequests`, independent of WebView2's unsupported Push API
- `Services/TopUpNotificationTracker.cs`: per-admin persisted deduplication and
  removal of notifications after requests are reviewed
- `Services/SingleInstance.cs`: per-Windows-user mutex and local named pipe;
  prevents duplicate monitoring and opens an existing hidden window
- `Data/LocalDatabase.cs`: local SQLite state
- `ZaKi.Dispatcher.csproj`: .NET 9 WPF packaging
- `installer/ZaKi-Admin-Windows.iss`: Windows installer definition
- `build-installer.ps1`: publishes the app and produces the installer

Version 1.3.3 keeps running in the tray when its main window is closed. Tray
actions open the panel/requests, test Windows notifications, or exit fully.
The installer offers background startup (`--background`) at Windows login.
WebView2 receives `window.zakiDesktopNotifications`; native notification clicks
open `/commission?requestId=...`. Web/native logout stops monitoring and clears
that administrator's notification history. Delivery uses native polling, not
FCM Web Push, and requires the background process and an internet connection.
The release script builds current web sources before embedding `webadmin.zip`.
Windows 1.3.3 installer output is
`windows/release/installer/ZaKi-Admin-Windows-Setup-1.3.3.exe`; the distribution copy
is `firebase/hosting/downloads/ZaKi-Admin-Windows-Setup-1.3.3.exe`.
It embeds the CRM, dispatcher requests and current Smart Dispatch panel. The tray
version comes from the assembly version. Package extraction, SQLite,
notification display/history and notification action checks passed. Background
Windows toasts still monitor balance requests only. Previous 1.3.0–1.3.2 downloads
are kept for compatibility with existing links. Version 1.3.3 packages the current
web panel (`index-w_y6-NGs.js`); package extraction/SQLite and notification-state
checks passed. Release logs and hash checks are in
`.release/cancellation-2026-10-16/`. Installer SHA-256:
`0fc44c3908ab9fc20b9d56040292113d9d7054f4aae0fbf6adaf98fa95cb888c`.
Hosting was republished on 2026-10-16 at `https://zakitaksometr.web.app` with
the 1.3.3 installer. Published HTML, JS and installer passed full SHA-256 checks;
all four existing APK downloads matched their pre-deploy hashes. Earlier Windows
installers remain available. No APK build, signing or Android asset update was
performed in this deployment.
Web staging output stays in `windows/release/webadmin-<version>/`, keeping the
installer download out of the embedded archive. A web rebuild empties Hosting;
copy release downloads back into Hosting before deploying a later web version.

Ignore `bin/`, `obj/`, `publish-onefile/`, `release/`, packaged EXEs/ZIPs, and
`Assets/webadmin.zip` unless the user is specifically building a release.

`macos/` is a small Electron packaging wrapper (`main.js`, `package.json`,
`build-macos.sh`), not another source implementation of the business logic.
Version 1.0.1 and `.github/workflows/build-macos.yml` now build the admin panel
from source before packaging, smoke-test the app and upload DMG checksums.
The four-file release snapshot is on `release/smart-dispatch-2026-10-16`, based
on published `origin/main` without exporting other local commits. GitHub run
`38852229912` could not start because the owner's account is locked due to a
billing issue; no new DMG was built or published. Resume that workflow after the
account issue is resolved, or run `macos/build-macos.sh` on a Mac. Before retrying
CI, refresh the branch with current admin sources: the reviewed four-file snapshot
does not export other local commits, including newer CRM/autocomplete changes.

## 7. Verification commands

Run commands from the directory shown. Installing dependencies may require
network access; do not reinstall when the existing environment is sufficient.

### Android

```powershell
cd android
.\gradlew.bat testDebugUnitTest
.\gradlew.bat assembleDebug
```

Unit coverage is currently small (`GreetingTest.kt` and
`CourierNotificationsSecurityTest.kt`, plus `service/TrackingStartPolicyTest.kt`
and `TrackingRouteRecoveryTest.kt` for tracking startup/gap recovery), so also
compile the affected Android variant for non-trivial changes.
`util/PickupArrivalPolicyTest.kt` covers stationary pickup arrival, moderate GPS
accuracy, stale fixes and uncertainty at the pickup-radius boundary.
For tracking changes, run `lintDebug` and the device scenarios in
`android/TRACKING_RECOVERY_CHECKLIST.md`; JVM tests cannot verify OS foreground
service exemptions or real GPS delivery.
`data/repository/ActiveDeliveryStatusSyncTest.kt` covers cancellation of current
and paused orders, concurrent duplicate events, reassignment, offline creation,
and preservation of queued completions.

### Admin panel

```powershell
cd admin-panel
npm run build
```

TypeScript plus Vite build is the main local web compilation check.
`npm run test:crm` runs actual React editors with Firebase/visual widgets mocked:
conflicting edits preserve drafts, revisions advance, addresses persist, and
in-flight refreshes cannot erase newly saved notes/colors.
`npm run test:push-worker` checks worker restart with no tabs, unrelated visible
pages, logout/account isolation, malformed payloads, and notification navigation.
`npm run test:order-autocomplete` checks cancellation/timeouts, projected queries,
input isolation from other controls/maps, latest draft submission, coordinate
invalidation, saved-address resets, and successful/empty/failed lookup results.
It runs real React components with visual widgets and Firebase substituted.
`node scripts/probe-order-suggestions.cjs` is a manual, read-only production probe
for the four phone/address prefix queries; it prints status/counts only.

### Cloud Functions

```powershell
cd firebase/functions
npm run build
```

`npm run test:acceptance:emulator` exercises actual acceptance/create/admin
assignment/reassignment/edit and chain-start endpoints with competing requests,
including empty capacity, cancellation/reuse, and editing at the limit. It also
checks actual Firestore rules: direct ownership/status/offer changes and forged
creation are denied, while Android route/meter updates remain allowed. The test
requires the isolated `demo-zaki-acceptance` emulator and disables external SMS
and integrations; fixtures have no FCM tokens or courier GPS locations.

`npm run test:dispatch` checks assignment algorithms, balance/chain/reservation
eligibility and mocked road matrices (all candidates, chunking, traffic request,
partial failures and unreachable routes). `npm run test:dispatch:emulator` uses
only `demo-zaki-dispatch` to verify competing searches/orders, reserved capacity,
acceptance, expiry/retry/decline races, eligibility rechecks and actual rules for
private locks and offer tokens. External SMS, push and Routes calls are disabled.
Queue transport/IAM and real-device push timing still need post-deploy checks.

Balance workflow verification (same Cloud Functions directory):
`npm run test:onboarding:emulator` tests OTP/auth/application/phone/review races and
private rules in isolated `demo-zaki-onboarding`, with no real SMS or token signer.
Admin `npm run test:courier-applications` tests reviewer gating, reasons, conflicts,
approval refresh and logout while passport data is loading.
`npm run test:balance` covers competing approvals, duplicate retries, no credit
on submission/rejection, paid/debt records, and low-balance event ordering.
`npm run test:operations` checks CRM validation and Tajikistan day/shift/commission
calculations. `npm run test:operations:emulator` exercises competing CRM saves,
delivery/taxi annotations, request ownership/idempotency, single reply outbox,
concurrent shift starts, midnight summaries and actual private Firestore rules
in the isolated `demo-zaki-operations` project. Device checks are listed in
`android/OPERATIONS_CHECKLIST.md`.

Proof-of-delivery verification (same directory): `npm run test:confirmation`
checks required evidence, JPEG envelope validation and code retry limits.
With Firebase CLI installed, `npm run test:confirmation:emulator` runs endpoint,
commission retry and actual Firestore rules checks against the isolated
`demo-zaki-confirmation` project using `firebase/confirmation-test.firebase.json`.
The test refuses to run without an emulator and disables external SMS/integrations.
For web verification without clearing release downloads, use
`npm run build -- --outDir ../.verification/confirmation-admin`; the normal build
targets `firebase/hosting` and clears it.

### Windows

```powershell
dotnet build windows/ZaKi.Dispatcher/ZaKi.Dispatcher.csproj
```
Run notification-state checks with
`dotnet run --project windows/ZaKi.Dispatcher.Tests -c Release`.
Release packaging: `./windows/build-installer.ps1 -Version 1.3.0`.
`--verify-package` checks the bundled panel/SQLite; `--verify-notifications
--output=<path>` verifies the Windows toast API without creating financial data.

## 8. Documentation reliability

Useful but potentially historical root documents include `README.md`,
`00_START_HERE.md`, delivery-chain guides, deployment reports, and release notes.
Use them for intent and operational context, not as proof of current code.

Priority when sources disagree:

1. Current executable source and build configuration
2. Firestore rules/indexes and client/backend call sites
3. Current tests
4. This map
5. README files, reports, checklists, and old release artifacts

## 9. Keeping this map useful

Update this file in the same change whenever you add/remove a major module,
entry point, route, Firestore collection, generated copy, or verification
command. Keep it concise: link to code; do not duplicate implementation details.
