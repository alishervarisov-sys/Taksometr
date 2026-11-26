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
| Courier city/private chats | Android `presentation/chat/CourierChatScreen.kt`, `CourierChatViewModel.kt` | backend `courier-chat.ts`, `util/ChatNotification.kt`, `firestore.rules`, `CHAT_CHECKLIST.md` |
| Chat media/stickers and city aliases | `presentation/chat/ChatComposer.kt`, `ChatMedia.kt`, `ChatMessageContent.kt`, `ZaKiStickers.kt` | backend `chat-city.ts`, `chat-content.ts`, `courier-chat.ts` |
| Courier home/pending orders | `presentation/home/HomeViewModel.kt` | `HomeScreen.kt`, `PendingOrdersMapScreen.kt`, `DeliveryRepositoryImpl.kt` |
| Active delivery/meter | `presentation/delivery/ActiveDeliveryViewModel.kt` | `ActiveDeliveryScreen.kt`, `LocationTrackingService.kt`, `DeliveryRepositoryImpl.kt` |
| Complete/cancel delivery | `presentation/delivery/DeliveryCompleteViewModel.kt` | `CompletionSyncWorker.kt`, backend `completeDelivery`/`cancelDelivery` |
| Optional proof of delivery | admin `pages/Deliveries.tsx`, Android `presentation/delivery/DeliveryCompletionDialog.kt` | `ActiveDeliveryViewModel.kt`, `DeliveryRepositoryImpl.kt`, backend `delivery-confirmation.ts`, `completeDelivery`, `firebase/firestore.rules` |
| Background GPS | `service/LocationTrackingService.kt` | `LocationRepositoryImpl.kt`, `RouteSyncWorker.kt`, `util/Constants.kt` |
| Shift tracking | `service/ShiftTrackingService.kt` | `BootReceiver.kt`, `courier_tracks` rules/indexes |
| Weekly courier timetable | admin `pages/CourierSchedule.tsx`, Android `presentation/schedule/CourierScheduleComponents.kt` | `domain/model/CourierSchedule.kt`, backend `courier-schedule.ts`, `courierSchedules` rules |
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
| Daily scooter rental | admin `components/CourierRentalDialog.tsx` (Couriers), backend `courier-rental.ts` | Android `profile/ProfileScreen.kt`, `domain/model/User.kt`, `AuthRepositoryImpl.kt`, `OperationsScreen.kt`, `ZaKiFirebaseMessagingService.kt`, rules |
| Rental debit reports / dashboard | admin `pages/Rentals.tsx` (`/rentals`), `components/RentalOverview.tsx` | backend `rental-reports.ts`, `getAdminRentalReport` / `getAdminRentalOverview`, `firestore.indexes.json` |
| Courier localization (tg/ru/en) | Android `util/CourierStrings.kt`, `LocalizedText.kt`, `LocalizationManager.kt` | profile/operations/inbox/summary/schedule/Home screens, `MainActivity.kt`, `AuthRepositoryImpl.kt`, backend `courier-localization.ts`, `getCourierNotifications`, `sendPushToCourier` |
| Admin compressed media and delivery sharing | `admin-panel/src/components/ChatSendDialogs.tsx`, `utils/chatMedia.ts` | `chat-delivery-share.ts`, `chat-content.ts`, Android `chat/ChatDeliveryMedia.kt` |
| Admin city/group/direct chat | `admin-panel/src/pages/CourierChats.tsx` (`/chats`) | `firebase/functions/src/chat-admin.ts`, `chat-admin-access.ts`, existing chat rules/indexes |
| Admin browser push | `admin-panel/src/adminPush.ts` | `admin-panel/public/firebase-messaging-sw.js`, backend `admin-push.ts`, `settings/webPush` |
| Release/deployment | `DEPLOY_INSTRUCTIONS.md` | current Gradle/package/csproj config; never deploy implicitly |

All Android paths in this table are relative to:
`android/app/src/main/java/com/zaki/taksometr/`.

## 3. Android application

### Entry points and architecture

- Application: `ZaKiApp.kt`
- Activity: `presentation/MainActivity.kt`
- Navigation: `presentation/navigation/NavGraph.kt`, `Screen.kt`
- Courier bottom navigation: `presentation/components/CourierBottomBar.kt`; Home, Orders (map on Home), Chats, Profile. Chat unread badge is shown on Home’s bottom item.
- Manifest/services/permissions: `android/app/src/main/AndroidManifest.xml`
- Build/version/dependencies: `android/app/build.gradle.kts`
- Embedded Android admin: `presentation/admin/AdminPanelScreen.kt` serves
  `android/app/src/main/assets/admin/` at the existing Hosting origin. Refresh the
  packaged panel from current React sources with
  `./android/tools/update-admin-assets.ps1` before building an admin APK.
  Version 1.10.25 / code 47 includes the tablet navigation, compact delivery list,
  device-width WebView viewport and 48 dp native toolbar. MainActivity handles
  window-size/orientation/keyboard changes to retain WebView forms and scroll
  state, and resizes for the keyboard. Android WebView skips the installable-web
  service worker so the embedded copy remains the source for its navigations.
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
`courier_chats?chatId={chatId}`,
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
  an existing delivery tracker. Visible launches use `startService` followed by
  immediate foreground promotion; background boot recovery uses
  `startForegroundService`. Home waits for a resolved profile before stopping a
  restored shift. Crashlytics distinguishes dispatch from successful promotion.
  Device startup/resume and live-location checks passed on HONOR LNA-LX2 / API 36
  in an isolated debug package on 2026-10-27; scope and remaining scenarios are in
  `android/TRACKING_RECOVERY_CHECKLIST.md`.
  `presentation/components/TrackingRecoveryNotice.kt`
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

Installable web app: `admin-panel/public/manifest.webmanifest`, PNG icons in
`public/icons/`, and root-scoped `public/admin-sw.js`, registered by `src/main.tsx`.
`components/InstallAdminApp.tsx` adds installation to the navigation menu, retains
the browser offer through login, hides in standalone/native wrappers, and provides
browser-specific manual instructions. The worker loads live navigations and caches
only `public/offline.html`. Firebase push retains its separate existing scope.
Verify with a staged build and `npm run test:push-worker`, then check manifest,
worker activation, install UI, and offline navigation in a browser.
Published on 2026-11-21 to `https://zakitaksometr.web.app`, Hosting version
`a3b2e3e381548616`, bundle `index-DkmmTOXD.js`. All 11 staged file hashes and
15 download links verified, existing Hosting configuration preserved. Live browser
verified manifest, activated worker, offline help and online recovery. Chromium's
installability check reported only the automated incognito context restriction;
actual installation on a handset remains a manual check. Release evidence is in
`.release/installable-admin-2026-11-21/`.

Entry chain:

```text
src/main.tsx → src/App.tsx → components/Layout.tsx → pages/*.tsx
```

`components/AdminShortcuts.tsx` provides authenticated web/embedded-Windows
shortcuts and a toolbar settings dialog. Defaults: F2 delivery creation,
Shift+F2 taxi creation, Alt+1..5 deliveries/taxi/map/couriers/chats, F1 settings.
`utils/adminShortcuts.ts` validates physical-key bindings (layout-independent),
duplicates and reserved browser/Windows commands. Users can record, disable,
cancel or reset bindings; explicit Save persists per-admin localStorage v1 in
the current browser/WebView profile, with cross-tab synchronization. Inputs and
visible dialogs/menus block shortcuts. One-shot router state opens existing forms
through `useOrderCreationShortcut`, including kept-alive pages. The Windows
`FullAdminWindow` receives current bindings through `ZAKI_SHORTCUTS`, forwards
matching native-toolbar keys to the DOM handler and clears them on navigation/
logout. WebView focus uses DOM keys directly. Windows 1.3.4 embeds this panel.

Authentication state is currently stored in browser `localStorage` by
`App.tsx`. Firestore and callable Function access is mostly implemented directly
inside each page, so for a page-specific task begin with that single page.

Active routes/pages:

- `/` → `Dashboard.tsx`
- `/couriers` → `Couriers.tsx`
  SMS courier deletion calls reviewer-protected `deleteRegisteredCourier`
  (`courier-onboarding.ts`): atomically removes the profile, application and its
  three photos, refuses active deliveries/chains, preserves order/financial
  history and disables the old private identity/OTPs. Its phone is released;
  a new SMS registration requires a new application/approval. Published on
  2026-10-31: `deleteRegisteredCourier` revision 1 (ACTIVE; anonymous requests
  rejected with 401 UNAUTHENTICATED) and admin bundle `index-DPv_67I_.js`, Hosting
  version `cdd91e73e5636ba0`. Release evidence:
  `.release/courier-deletion-2026-10-31/`. Existing Hosting files/config retained;
  no production courier was deleted for verification.
  SMS applications are in `components/CourierApplications.tsx`: private reviewer
  Firebase Auth session, documents, approve/reject/reason, revision checks and
  explicit phone binding for old accounts. Legacy panel adminId does not grant
  document access. Published on 2026-10-16 with Google reviewer sign-in,
  web bundle `index-Dg3qMT_n.js`; Android and desktop installers were not updated.
  Clicking a courier row opens `components/CourierDetailsDialog.tsx`: live profile,
  photos/documents, lifetime delivery totals by status and recent orders.
  Published to `https://zakitaksometr.web.app` on 2026-10-07 (Hosting only).
- `/courier-schedule` → `CourierSchedule.tsx`: shared Monday–Sunday timetable,
  individual day editing and bulk assignment to selected/all eligible couriers.
  Protected Firebase Auth session; existing global reviewer grants are accepted.
- `/winner` → `Winner.tsx`
- `/tariffs` → `Tariffs.tsx`
- `/deliveries` → `Deliveries.tsx`
  Delivery details show the full order document ID above the map with a copy
  button, success/error feedback and selectable text for manual copying.
  Published on 2026-10-20 (Hosting only), bundle `index-DVbpYVIr.js`;
  all 13 installer hashes were preserved.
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
  Dashboard and Statistics share `components/CourierPaymentsSummary.tsx`:
  one live `transactions` subscription totals only `TOP_UP` rows explicitly
  marked `PAID`, in integer cents. Dashboard shows today only; Statistics defaults
  to today and uses its existing period/date selector. Calendar boundaries are in
  Dushanbe (`utils/statisticsPeriod.ts`), with a shared clock for day rollover.
  Both filter by payment date (`paidAt`, legacy fallback to status update or
  creation time). Returning a top-up to `DEBT` removes it from these totals.
  Published to admin Hosting on 2026-10-31: version `2850c7dceb5905bd`,
  bundle `index-DQX64Qyj.js`. Release evidence is in
  `.release/courier-payments-daily-2026-10-31/`; existing files and Hosting config
  are preserved. No backend or installer update is needed for the web feature.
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

Android 1.10.14 (versionCode 36, target API 36) was published on 2026-10-19 with
courier chats and the current privacy/location disclosure changes. All 32 JVM
tests, `lintDebug` and `assembleRelease` passed. Its package and signer match
1.10.13 (code 35), supporting an in-place sideload update. Downloads are
`/downloads/ZaKi-Taksometr-v1.10.14-release-SIGNED.apk` and
`/downloads/ZaKi-Taksometr-latest.apk` on `https://zakitaksometr.web.app`.
Signed APK SHA-256:
`aad10bc719a25b1e16362e5ce530a7ba48bc9504d0f1a20734b0c96338b5cbfa`.
Only the two APK paths changed in Hosting; other live paths/configuration were
preserved. Device chat/push checks and legacy profile security hardening remain
outstanding in `CHAT_CHECKLIST.md`. This APK uses the retained sideload signing
key, independently of the separate Google Play upload key.

Android 1.10.15 (versionCode 37) was published on 2026-10-20 with chat photo/voice
messages, ZaKi stickers, shared app/chat authentication, canonical city rooms,
device push fixes and updated bottom navigation. All 32 JVM tests, `lintDebug`
and `assembleRelease` passed. Package and signer match 1.10.14 (code 36), supporting
an in-place sideload update. Downloads are
`/downloads/ZaKi-Taksometr-v1.10.15-release-SIGNED.apk` and
`/downloads/ZaKi-Taksometr-latest.apk` on `https://zakitaksometr.web.app`.
Both published files passed full SHA-256 verification:
`ef1e32eb895a7c1045b167e3cb72d63274344d4e9afade053bf94da630371658`.
All other live Hosting paths and configuration were preserved. Photo capture,
voice recording/playback and FCM still require real-device verification.

Android 1.10.16 (versionCode 38) was published on 2026-10-20 with faster chat
opening, admin badges, pinned messages, group restrictions, polls, video playback
and shared delivery/location cards. All 32 JVM tests, `lintDebug` and
`assembleRelease` passed. Package and signer match 1.10.15 (code 37), supporting
an in-place sideload update. Downloads are
`/downloads/ZaKi-Taksometr-v1.10.16-release-SIGNED.apk` and
`/downloads/ZaKi-Taksometr-latest.apk` on `https://zakitaksometr.web.app`.
Both published files passed full SHA-256 verification:
`ac253a7b16da5f694448dd7b7e8b25c6e8b64214d858afac1ff2913a66ea4994`.
Other live Hosting paths and configuration were preserved. Actual handset video
playback, polls/moderation and FCM remain manual checks in `CHAT_CHECKLIST.md`.

`functions/src/courier-capacity.ts` serializes delivery/chain admissions through
server-only `courierWorkLocks/{courierId}` documents. Creating, accepting,
assigning, reassigning or editing an assignment and both chain-start endpoints
check current active deliveries/chains in the same transaction as admission.
The Couriers page sets a per-courier limit of one or two active deliveries
through `setCourierActiveOrderLimit`. Only a verified courier administrator can
change `users/{courierId}.activeOrderLimit`. Profiles without the field use two.
Admission and Smart Dispatch use the current limit. Lowering it preserves active
deliveries and blocks new ones until the count drops below the limit. Chains are
mutually exclusive with deliveries. Android reads the limit from the courier
profile for offer acceptance and uses the cached profile for offline creation.
Published on 2026-11-13: 14 Cloud Functions, Firestore rules and the admin
Hosting version `e9922530bda6f70d`. All 15 installer links were verified.
Deployment evidence is in `.release/courier-limit-2026-11-13/`.
Completion/cancellation needs no counter repair: capacity comes from actual orders.
Delivery creation and lifecycle/assignment fields are Function-only; direct
Firestore updates allow only Android route points and live meter fields
(`route`, `currentSpeedKmh`, `maxSpeedKmh`, `distanceMeters`, `liveCost`).
Offline creation already replays through `createDelivery`. Existing custom
callable identity semantics are unchanged. Deploy the updated admission Functions
and Firestore rules together; client rebuilds are not required for this change.

`adminReleaseOrderToMarketplace` returns active/pending orders to `OPEN_POOL`
in a transaction, clears personal offer restrictions and the matching reservation,
and sends `ADMIN_MARKETPLACE_ORDER` to every non-blocked on-shift courier,
including the former owner. The release broadcast uses the existing Android
new-order channel/sound and a system notification for background delivery.
Original order IDs/creation history stay intact. Covered by
`npm run test:acceptance:emulator`, with FCM mocked (no real pushes).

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

Courier localization: existing `Strings.kt`/`LocalLanguage` is complemented by
`CourierStrings.kt` and composable `ct()` for tg/ru/en text in rental, top-ups,
transfers, operations, inbox, shift summaries, timetable and Home system UI.
`CourierMessage` resolves success messages and amounts in the display language;
`LocationUtils` uses locale-aware money formatting, including negative dirams.
`MainActivity` applies the chosen locale and retries `setCourierLanguage` while
the matching courier is signed in. This authenticated callable only updates its
own courier's `preferredLanguage`; direct client edits are denied by rules.
`courier-localization.ts` formats financial/system push and inbox entries without
rewriting stored ledger/outbox text or free-form dispatcher content. Inbox calls
include `language`, and obsolete language/account responses are discarded.
Tests: Android `CourierLocalizationTest` checks catalog languages/placeholders,
negative cents, system descriptions, names and display-time language changes;
Functions `npm run test:localization` and `npm run test:rental:emulator` cover
notification text and actual language-auth/rules/financial invariants.
Published 2026-10-31: `setCourierLanguage`, `getCourierNotifications`,
`sendCourierNotification`, `retryCourierNotifications`, `topUpBalance`,
`reviewBalanceTopUp` and Firestore rules. All six Functions are ACTIVE;
anonymous language changes return 401, the empty localized-inbox probe returns
200 and published rules match source. Reports:
`.release/localization-2026-10-31/`. No production courier preference was changed
by verification; the updated app sets its own language after installation.

Daily scooter rental (`courier-rental.ts`, published 2026-10-31):
The admin `/rentals` section (`pages/Rentals.tsx`) reports balance debits, rather
than cash received, with an inclusive Dushanbe date range (up to 366 days), optional
courier filter, complete period sum/count and 50-row pagination. `createdAt`
determines the period; `rentalDate` separately identifies catch-up rental days.
Select any current courier to enable/edit/disable rental in the existing editor.
`RentalOverviewProvider` shares one verified session and 60-second refresh across
cached pages. Dashboard shows active rentals, current daily rates, today's and
month-to-date debits, plus renters with negative general balances (not rental debt).
`rental-reports.ts` exports `getAdminRentalReport` / `getAdminRentalOverview`, using
the same private global grants as rental settings. Server REST sum/count queries
keep Admin SDK 11 unchanged and use matching amount-inclusive indexes. Totals and
pages share a Firestore readTime; changing filters starts a fresh report. The
overview reads only projected courier directory fields and private rental configs.
Functions `npm run test:rental-reports:emulator` covers authorization, cents,
snapshot pagination/tied times, Dushanbe boundaries and read-only behavior in
isolated `demo-zaki-rental-reports`. Admin `npm run test:rental` covers report and
editor behavior, shared refresh, failures and session isolation;
`npm run build -- --outDir ../.verification/rental-reports-admin` builds the web UI.
Publication evidence is in ignored `.release/rental-reports-2026-10-31/`.
Published 2026-10-31: both report callables are ACTIVE (Node 22) and reject
anonymous requests with 401; both amount-inclusive transaction indexes are READY.
Read-only production checks passed for all-courier and individual-courier report
queries. Hosting version `d2f6a446fee9bc67` serves admin bundle
`index-D61gn-N6.js`; existing Hosting config and download files are preserved.
Browser fixture checks covered report/dashboard layout and enabling the rental
editor for a courier without an active rental, including a 390px viewport.

`getCourierRental` / `saveCourierRental` require Firebase Auth and a private enabled
global `courierRentalAdmins/{uid}` grant, falling back to `courierReviewAdmins` only
when no explicit rental grant exists. Legacy adminId/SUPER_ADMIN strings never grant
rental access. Couriers -> Rental opens the editor using the existing verified
reviewer Google session. Settings and revision audit live in server-only
`courierRentals/{courierId}` and `audit/{revision}`. `chargeCourierRentals` runs every
minute, with all times fixed to Asia/Dushanbe. First debit uses the next future
selected time. Each enabled calendar day charges the full amount, even off shift,
blocked or with insufficient funds; balances may become negative. One transaction
updates balance and schedule and writes `SCOOTER_RENTAL` ledger/outbox entries with
deterministic `rental_{courierId}_{YYYY-MM-DD}` IDs. Retries/concurrent jobs cannot
charge twice per local day. Outages catch up up to 31 days per courier per run;
configuration changes settle due days first, disabled days are not charged.
Read-only user projections: `rentalEnabled`, `rentalDailyAmount`, `rentalDebitTime`,
`rentalNextDebitAt`, `rentalLastDebitAt`. Profile shows active terms/next debit;
Operations and Commission label/filter rental entries. Existing notification outbox,
FCM retries and courier inbox retain each debit even when push delivery fails.
On 2026-10-31 the three rental Functions, `sendCourierNotification`,
`retryCourierNotifications` and Firestore rules were deployed to auva-70253.
All five Functions are ACTIVE; the two rental callables reject anonymous requests
with 401. The minute scheduler is ENABLED in us-central1 with Asia/Dushanbe time.
Published rules match tested source. Admin Hosting runs `index-CHlr0unw.js`,
version `f13108d8210b0d5b`; /couriers and published file hashes passed verification,
all 15 prior downloads and Hosting configuration were retained. Evidence:
`.release/rental-2026-10-31/`. No courier rentals were enabled by this deployment.
Phone push delivery still requires a device check after the Android update.
Verification: Functions `npm run test:rental:emulator` (isolated demo-zaki-rental,
actual rules/concurrent financial writes); admin `npm run test:rental` and
`npm run build -- --outDir ../.verification/rental-admin`; Android
`testDebugUnitTest compileDebugKotlin`.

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

Weekly planning (published 2026-10-26): `functions/src/courier-schedule.ts`
owns `getAdminCourierSchedule` / `saveAdminCourierSchedule`. Private
`courierScheduleAdmins/{FirebaseUid}` grants (`enabled: true`, no city scope)
authorize global schedule administration; missing grants fall back to existing
global `courierReviewAdmins`. Explicit disabled or city-scoped grants deny access.
Public roles, legacy adminId and `SUPER_ADMIN` strings never authorize these calls.
`courierSchedules/{YYYY-MM-DD Monday}` contains timezone `Asia/Dushanbe`, revision,
updatedAt and rows of courierId/name/city/seven nullable `{startMinute,endMinute}`
cells. End before start means the next day. Saving atomically checks revision,
courier eligibility and adjacent-week overnight overlaps; names come from users.
Only Functions write; authenticated approved couriers and global schedule admins
can get individual weeks. Listing, private audit rows and grants are denied.
Android `presentation/schedule/CourierScheduleComponents.kt` listens only while
STARTED, clears data on auth changes, shows offline cache status, highlights the
current UID in Profile → «График смен», and shows the scheduled interval on Home.
Home also reads the previous week for Sunday night shifts. Planned shifts never
change isOnShift, actual shift sessions, GPS collection or order eligibility.
Verify with Functions `npm run test:schedule:emulator` (isolated
`demo-zaki-schedule`), admin `npm run test:schedule` and staged build
`npm run build -- --outDir ../.verification/courier-schedule-admin`, Android
`testDebugUnitTest assembleDebug '-Pkotlin.incremental=false'`.
Both schedule Functions were created in auva-70253/us-central1 on 2026-10-26,
verified ACTIVE and rejecting anonymous requests with HTTP 401 UNAUTHENTICATED.
Published Firestore rules exactly match the emulator-tested source. Admin Hosting
at `https://zakitaksometr.web.app/courier-schedule` runs bundle `index-B0EnR2TA.js`,
Hosting version `68406732d7791bed`. All 14 existing download hashes and live
Hosting configuration were retained; all download URLs returned HTTP 200.
Deployment and verification reports: `.release/courier-schedule-1.10.19/`.
Android Play AAB 1.10.19 (versionCode 41) is prepared separately; the user will
upload/publish it. Its embedded admin assets use the web build published 2026-10-26.
No minimum-version setting, courier schedules or grants were changed in production.
Automatic carry-over: opening an unpublished week in the admin returns a draft
from the last published earlier week (`copiedFromWeek`), preserving daily hours
and off days. Only currently eligible couriers are inherited, with current names.
Existing weeks, including explicitly empty publications, never get overwritten.
Reading a draft does not write assignments; the admin edits or immediately
publishes it with the existing save action. The existing `weekStart` field's
single-field index selects the previous publication; no new rules/indexes or
Android contract changes are needed.
Published 2026-10-27: `getAdminCourierSchedule` revision 2 (ACTIVE, anonymous
requests return 401), admin bundle `index-DwIoNJYT.js`, Hosting version
`2b508c13a1c59e54`. Carry-over emulator/UI tests and staged build passed.
Existing rules and courier schedules were not changed by deployment. Release
reports: `.release/courier-schedule-carryover-2026-10-27/`. The prepared Play
AAB remains unchanged; courier apps receive the same published-week contract.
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
- `courierRentals`, `courierRentalAdmins`: private daily rental schedules/audit and trusted admin grants
- `adminPushTokens`: server-only browser FCM token registrations
- `courier_tracks/{courierId}/points`: on-shift breadcrumbs
- `courierNotifications`: durable notification queue/status
- `courierChats/{chatId}`: server-owned city/direct rooms, `messages` (ordered sequence), `receipts/{uid}` (read sequence/mute); private `courierChatLoginLimits` and `courierChatSendLimits` throttle chat authentication/sends.
- `courierChats/{chatId}/attachments/{messageId}`: bounded private JPEG/M4A payloads, fetched separately from message lists.
- `courierChatCities`, `courierChatProfiles`: private canonical city routing/membership; aliases share one pinned room, prior rooms remain read-only history.
- `courierChatDevices`, `courierChatPushDeliveries`: private multi-device FCM ownership/logout tombstones and per-device retry records (seven-day TTL).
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

Published 2026-10-27: configurable shortcuts in the web panel and Windows **1.3.4**.
Bundle `index-CHezRrby.js`, Hosting version `2732c0ff25c564be`. The settings
button records per-admin local shortcuts, detects conflicts, and supports disable,
cancel and reset. The installer is available at
`https://zakitaksometr.web.app/downloads/ZaKi-Admin-Windows-Setup-1.3.4.exe`;
SHA-256 `cf652e1722cac42ec8ee0724c76850ff4d518a5e27025fde92984c6b0e5e72a3`.
Web/Windows builds, shortcut UI tests, browser save/reload/use, native notification
regressions, package extraction/SQLite and embedded-vs-web hashes passed. Published
HTML, JS and installer matched local SHA-256; the deliveries route returned 200.
All 14 prior downloads, 26 unchanged Hosting files and the Hosting configuration
were preserved. No Functions/rules deployment. Reports:
`.release/shortcuts-2026-10-27/`; installer staging: `windows/release/webadmin-1.3.4/`.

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
`npm run test:courier-deletion` exercises SMS/legacy deletion, confirmation cancel,
access/active-work failures, pending buttons and removal of successful rows.
`npm run test:payments` checks shared live paid top-up totals, payment-date
periods, status reversals, legacy timestamps, cents, cache/error states and cleanup.
`npm run test:shortcuts` checks cached-page creation/history, keyboard layouts,
input/modal protection, recording/conflicts, save/reload/failure, disable/reset/
cancel, per-account isolation, cross-tab updates, corrupt storage, desktop binding
sync and listener cleanup.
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

SMS text passes through `firebase/functions/src/sms-text.ts` in both delivery
and taxi transports. It abbreviates templates and, when necessary, descriptive
names/addresses; phones, monetary values, confirmation codes/instructions and
the existing application URL are preserved. All delivery completion paths append
`https://clck.ru/3TuGb6`. The transport refuses text still exceeding 134 UTF-16
code units and logs its length (never sends an oversized SMS).
Verify with `npm run build` then `node lib/sms-text-self-test.js` from
`firebase/functions/`; tests do not send messages.
Deployed on 2026-10-22 to `auva-70253`: all 15 SMS-sending callable/scheduled
entry points updated successfully. TypeScript build, SMS self-test and delivery
confirmation self-test passed; no paid test SMS was sent.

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
It also checks reviewer-only deletion, active-work refusal, concurrent retries,
photo removal, preserved history, denial of old sessions/OTP/reapproval and fresh
registration with the released phone number.
Admin `npm run test:courier-applications` tests reviewer gating, reasons, conflicts,
approval refresh and logout while passport data is loading.
`npm run test:balance` covers competing approvals, duplicate retries, no credit
on submission/rejection, paid/debt records, and low-balance event ordering.
Chat verification: `npm run test:chat:emulator` uses only `demo-zaki-chat` and tests
city isolation, membership, idempotent concurrent sends, throttling, receipts,
mute, real read/write rules and the Android rooms query. `CHAT_CHECKLIST.md`
documents device checks and release prerequisites. Chat Functions/rules/indexes
were deployed to `auva-70253` on 2026-10-19 (seven Functions, rules, city/members
index verified READY). All six callable endpoints reject anonymous requests.
Android chat changes are distributed in APK 1.10.14; device checks and legacy
profile security hardening remain outstanding; see `CHAT_CHECKLIST.md`.
APK 1.10.15 shares the main app Firebase session with Chats:
password app login uses `courierChatLogin`, SMS reuses its existing session.
No separate chat login form; old local-only sessions reauthenticate via main
app login once. “Написать курьеру” refreshes/searches all eligible same-city
colleagues, including off-shift couriers, from the list or a conversation.
Chat regression coverage also tests the two actual Bokhtar labels, preserved
history, private photo/voice payloads, sticker allowlist, both old/new room-list
queries, multiple recipient devices, mute/read suppression, transient retry,
account switching and logout. Android media/notification changes are distributed
in APK 1.10.15; real-device capture/playback/FCM checks remain manual.
On 2026-10-19 the nine-function city/media/push revision and rules were deployed;
the cityKey/members index `CICAgJiWxIIK` was verified READY, both query variants
passed emulator rules tests and eight callables rejected anonymous empty requests.
Voice is foreground-only AAC/M4A (60 s/300 KiB); photos are resized JPEG (180 KiB
client target/200 KiB server cap); attachments have room-scoped private reads.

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


### City chat administration (Android 1.10.16)

`/chats` is the web admin's live city-group and personal courier inbox. Firebase
Auth and private `courierChatAdmins/{uid}` grants authorize chat administration;
existing enabled `courierReviewAdmins/{uid}` grants are reused when no chat grant
exists. Legacy `adminId`, public user roles and hardcoded panel login never grant
chat access. An explicit disabled chat grant overrides reviewer access. Grant
fields: `enabled: boolean`, `name: string`, optional `cityKeys: string[]` of canonical
keys; omitted/empty keys participate in every city. Grants are provisioned by a
trusted Firebase operator, never written through public client rules. City-scoped
admins see their groups and only DMs in which they participate. Courier-to-courier
DMs remain private even from group admins.

Admin Functions: `adminChatBootstrap`, `adminChatOpen`, `adminChatSend`,
`adminChatRead`, `adminChatModerate`, `adminChatRegisterDevice`; authenticated
couriers/admins vote through `courierChatVote`. Moderation supports room-scoped
send bans/unbans, pin/unpin, message removal and closing polls, with private
`courierChats/{id}/moderation` audit rows. Polls have 2–8 choices, one mutable vote
per participant; private message `votes/{uid}` records prevent duplicate voting,
while aggregate counts are visible to the room. Only Functions mutate these data.

`courierChatAdminDevices` stores protected UID-bound browser subscriptions.
`courierChatPush` delivers independently to eligible couriers and admins with
per-device retry/deduplication. The service worker handles `ADMIN_CHAT`, checks a
separate persisted verified-UID session, uses generic previews and opens
`/chats?chatId=...`. Admins enable browser push using the page button after granting
notification permission and configuring the existing public VAPID key. This does
not add native Windows notification polling or publish a desktop installer.

Android shares the Home chat ViewModel with the Chats route. Returning to Chats
reuses its live state instead of clearing/rebootstrapping it; first opening no
longer waits for an FCM token or the full courier directory. The directory loads
when choosing a recipient, with city admins first. Warm server bootstrap reuses
canonical city routing and migrates old missing history metadata once, preserving
old groups. Couriers see administrator badges, pinned text, group send restrictions
and polls. Real device/network opening time and FCM display still need device checks.

Verification: Functions `npm run test:chat:emulator`; web `npm run test:chats`,
`npm run test:push-worker`, `npm run build -- --outDir ../.verification/chat-admin`;
Android `testDebugUnitTest assembleDebug lintDebug`. On 2026-10-20 the server
revision was deployed to auva-70253: all 16 chat Functions and Firestore rules
completed successfully; all 15 callables rejected anonymous empty requests with
403 PERMISSION_DENIED. On 2026-10-20 the admin Hosting site was also updated at
https://zakitaksometr.web.app/chats (bundle index-J35ue1cN.js and ADMIN_CHAT
service worker). The release was staged separately and copied without clearing
Hosting; all 11 existing installer SHA-256 hashes were preserved. That deployment
did not update Android or the embedded Windows panel; APK 1.10.16 followed
separately. No production test messages/pushes
or admin-grant changes were made.


### Compressed admin media and delivery/location cards (published 2026-10-20)

Web Chats adds a photo/video preview dialog and a delivery/location share dialog.
`components/ZaKiSticker.tsx` renders the six courier STICKER IDs as local SVG
mascots matching Android ZaKiStickers.kt. Unknown IDs keep the text fallback;
deleted messages do not render stickers. Covered by `npm run test:chats`.
The admin-sticker revision adds six `ZAKI_ADMIN_*` IDs (accepted/checking/
wait/contact/thanks/shift), a headset mascot and the admin-only picker in Chats.
`parseChatContent(data, true)` is used only after trusted admin authorization;
courier sends reject these IDs. Android `zaKiAdminStickers` renders the new set
without adding it to the courier composer. Older APKs retain the text fallback.
Published on 2026-10-20: `adminChatSend`, `courierChatSend` and Hosting
(`index-IuTWOHnz.js`). All 17 callable endpoints reject anonymous empty requests
with 403 PERMISSION_DENIED. A new APK is still required for graphics on phones;
no APK or Windows installer was released. All 13 installer hashes were preserved.
Validation: `npm run test:chats`, staged web build (`index-IuTWOHnz.js`),
isolated `npm run test:chat:emulator` (all six admin IDs sent/read; courier sends
rejected), and Android `compileDebugKotlin` passed.
`utils/chatClipboard.ts` reads image/video files from user paste events. Pasting
into the composer or media dialog reuses compression/preview and requires explicit
Send; text/link paste remains native. Browser clipboard file support varies;
file selection remains available. Pasted drafts clear on room/account changes.
Clipboard media and sticker rendering were published to Hosting on 2026-10-20,
bundle `index-Csjb5N7C.js`; chat UI tests and production build passed. All 13
installer hashes were preserved; no Functions or installer release was required.
Images are decoded onto canvas, resized to <=1280 px and re-encoded as JPEG
<=200 KiB (no source metadata). Browser MediaRecorder/canvas re-encodes video,
maximum 30 s / 650 KiB, <=640 px, bounded bitrate; MP4 preferred, WebM fallback.
Audio is routed into the recording and not to speakers; cancellation, backgrounding,
account/room changes and component disposal stop processing and release streams,
frames and AudioContext. Oversized/unsupported videos show an actionable error.
Compressed output is previewed before sending. Private Firestore attachment
storage is reused; no public media URLs/new Storage permissions are introduced.
The 650 KiB binary bound keeps the base64 attachment below Firestore's 1 MiB limit.

`adminChatDeliveryOptions` returns a projected list of recent orders for the chat;
`adminChatDeliveryPreview` validates a selected reference without posting it.
`adminChatSend` resolves ORDER/LOCATION cards from authoritative delivery/courier
records. It whitelists addresses, coordinates, status, courier display name and
amount; client phones, recipient codes, internal comments and full trails are
excluded. Location choices: pickup, destination, last known assigned-courier GPS
with measurement time. Cards are snapshots, not live tracking or reassignment.
Known order city must match the selected chat; scoped admins cannot share an old
unassigned order with unknown city. Global admins explicitly choose its destination
chat. Retrying preserves the original snapshot; deleting a message removes shared
card data or the video attachment too.

Deliveries detail and the busy-courier map popup link to a prefilled Chats share
dialog. No link sends automatically: the administrator selects the chat and reviews
before posting. Android renders the shared cards/map links and plays private short
MP4/WebM videos through VideoView, pausing on background and removing temporary
files on close. Older clients retain plain-text order/location summaries; video
playback requires the new client build.

Validation: isolated chat emulator tests exercise actual 650 KiB Firestore writes,
private media reads, invalid bounds/container claims, projected sharing, city scopes,
forged GPS rejection, idempotent snapshots and deletion. `npm run test:chats` includes
actual dialog preview/cancellation/stale-response checks. A synthetic local browser
media check compressed a 525678-byte sound/video MP4 to 92122 bytes, 640x360 with
nonzero decoded audio, and compressed a PNG to 13592-byte JPEG. Android JVM tests,
assembleDebug and lintDebug pass. On 2026-10-20 all 18 chat Functions and the web
panel were published to auva-70253 / zakitaksometr (bundle index-CyN-be14.js).
All 17 callable endpoints reject anonymous empty requests with 403 PERMISSION_DENIED.
The web output was copied from .verification/chat-media-admin without clearing
Hosting; all 12 existing local installer hashes were preserved. This deployment
does not publish an updated Android APK or Windows installer. Real device media
playback and authenticated push checks remain manual; no production test messages,
pushes or administrator-grant changes were made.

## Google Play bundle 1.10.17 (2026-10-20)

Signed upload artifact: `.release/google-play-1.10.17/ZaKi-Courier-1.10.17-play.aab`
(versionCode 39), alongside R8 `mapping.txt` and Russian release notes.
Build, 32 JVM tests, release lint and signature/ZIP checks passed; details and hash
in `android/play/verification.md`. Console upload remains blocked as recorded in
`android/play/console-status.md`; this is a prepared bundle, not a published release.

Latest prepared Play bundle: **1.10.25 / code 47**, 2026-11-21,
`.release/google-play-1.10.25/ZaKi-Courier-1.10.25-play.aab`. Includes the tablet
admin WebView and current embedded React panel. All 43 release JVM tests,
lintRelease (0 errors), bundleRelease, the existing upload certificate,
bundletool and ZIP/16 KiB configuration checks passed. Embedded admin files match
the signed AAB. Device rotation/keyboard checks remain incomplete because the
emulator System UI repeatedly stopped responding. The user uploads the bundle.
Play Console is accessible as of 2026-11-21; published Production is 1.10.23 / code
45, released 2026-11-14. Details: `android/play/console-status.md`.

Previous prepared Play bundle: **1.10.24 / code 46**, 2026-11-13,
`.release/google-play-1.10.24/ZaKi-Courier-1.10.24-play.aab`. Courier screens
use the per-courier active order limit. All 43 release JVM tests, lintRelease
(0 errors), upload signature, bundletool and ZIP/16 KiB validation passed.
The user uploads the bundle and submits it for review.

Previous prepared Play bundle: **1.10.23 / code 45**, 2026-11-12,
`.release/google-play-1.10.23/ZaKi-Courier-1.10.23-play.aab`. Version bump for the
first Production release. Existing upload certificate, all 43 release JVM tests,
lintRelease (0 errors), bundletool validation and ZIP/16 KiB checks passed.
The user uploads the AAB and submits it for review.

Previous prepared Play bundle: **1.10.22 / code 44**, 2026-10-31,
`.release/google-play-1.10.22/ZaKi-Courier-1.10.22-play.aab` (11,064,140 bytes),
signed with the same Play upload key. Adds tg/ru/en localization of rental,
balance/transfers, operations, inbox, summaries, timetable and Home system UI;
145 text entries, safe negative-cent formatting and authenticated push-language
sync. All 43 release JVM tests, lintRelease (0 errors), bundleRelease,
signature/certificate, bundletool and ZIP/16 KiB checks passed. R8 mapping,
Russian notes, checksums and verification evidence are included. Embedded admin
is the same rental build as 1.10.21; localization backend/rules are published.
User uploads the AAB to Play; handset localization/push checks remain manual.
SHA-256: `a3d68e7021d18e0d16ae98c21b81aefa19956822c26b79f87372c659978ce850`.
Details: `android/play/verification.md`.

Earlier prepared Play bundle: **1.10.21 / code 43**, 2026-10-31,
`.release/google-play-1.10.21/ZaKi-Courier-1.10.21-play.aab` (11,046,358 bytes),
signed with the existing Play upload key. Daily scooter rental profile/push and
operations support, with embedded admin matching published `index-CHlr0unw.js`.
All 39 release JVM tests, lintRelease, bundleRelease, jarsigner/certificate,
bundletool and ZIP/16 KiB checks passed. R8 mapping, Russian notes, checksums and
verification evidence are included. Backend/rules/Hosting are published as
recorded above; the user uploads this AAB to Play. Handset rental push and
installation through Play remain untested. SHA-256:
`81a17663de637eb67a42fa11003df11683059580267d553dcd161ef641805eb1`.
Details: `android/play/verification.md`.

Earlier prepared Play bundle: **1.10.20 / code 42**, 2026-10-27,
`.release/google-play-1.10.20/ZaKi-Courier-1.10.20-play.aab` (12,114,446 bytes),
signed with the existing Play upload key. All 39 release JVM tests, lintRelease,
bundleRelease, signature, bundletool and ZIP/16 KiB configuration checks passed.
It includes the GPS startup crash fix, checked on HONOR / API 36 in a separate
debug package; the signed AAB has not been installed through Play. R8 mapping,
Russian release notes and verification evidence are included. Upload belongs to
the user; no Play upload or minimum-version change was made. SHA-256:
`a4259415f7a862235e0a0a6e9c1ed3398002497a47230992bcda3ff117be9249`.
Details: `android/play/verification.md`.

Previous prepared Play bundle: **1.10.19 / code 41**, 2026-10-26,
`.release/google-play-1.10.19/ZaKi-Courier-1.10.19-play.aab` (12,114,044 bytes).
Existing upload certificate reused. All 36 release JVM tests, lintRelease,
bundleRelease, jarsigner verification, bundletool validation and ZIP/16 KiB
configuration checks passed. Embedded Android admin matches the published web
build byte-for-byte. SHA-256:
`87cbf294927c04cd97f1835da448870529c0f8baeb8d7ec33e6db278dbf77599`.
Release folder includes R8 mapping, Russian release notes and verification data.
Play Console upload/publication belongs to the user; this task did not open Play
Console or change minimum-version settings. Device/internal-track checks remain
outstanding. Details: `android/play/verification.md`.

### Courier inline sends and hold-to-record (published 2026-10-20)

Android `ChatComposer.kt` records while the microphone is held and sends on release;
cancelled gestures, backgrounding and room disposal discard the recording. A newly
granted microphone permission requires a fresh press. TalkBack exposes start/send
actions. Recording auto-sends at 60 seconds. `CourierChatViewModel.kt` keeps local
outgoing bubbles per room through compression, sending and retryable errors, uses
the server's UID-prefixed message IDs for reconciliation and reuses the same request
ID/payload on retry. Pending bubbles are in memory, not a durable offline queue.
Text and sticker sends appear immediately; selecting media begins inline sending.
Photos use the existing metadata-free JPEG compressor (<=180 KiB).
`ChatVideoCompressor.kt` uses Media3 Transformer 1.4.1 for H.264/AAC MP4, 24 fps,
480x480 fit, duration-based video bitrate and 32 kbps audio; input duration must
be 0.5–30 seconds and output must fit 650 KiB. Compression times out after 3 minutes
and releases its transformer/temp file on completion or cancellation. Unsupported
or oversized output remains a retryable bubble. `courier-chat.ts` accepts VIDEO
from authorized couriers through the existing bounded private attachment contract;
POLL remains admin-only. Published on 2026-10-20: `courierChatSend` revision 7 is
ACTIVE and rejects an anonymous empty request with HTTP 403 PERMISSION_DENIED.
Android APK 1.10.18 (versionCode 40) passed release JVM tests, assembleRelease and
lintRelease with full Kotlin recompilation (`-Pkotlin.incremental=false` avoids
stale top-level Kotlin metadata). Its signer matches 1.10.16, permitting an in-place
sideload update. Signature, package/version and 16 KiB ZIP alignment were verified.
Downloads on `https://zakitaksometr.web.app`:
`/downloads/ZaKi-Taksometr-v1.10.18-release-SIGNED.apk` and
`/downloads/ZaKi-Taksometr-latest.apk`. Both returned HTTP 200 and full SHA-256
`181d5ab20d7b95dd24ddd561a3dc2f3c300480631a11d72c326d8005d46fdc61`.
Hosting version `8ba7819a45a86994` preserves all 26 other live file hashes and the
live Hosting configuration. Release reports and R8 mapping are retained in
`.release/chat-inline-1.10.18/`. No mandatory-upgrade setting, Windows installer,
Google Play release or production chat message was changed.
Verification: chat emulator suite (courier video send/retry, private reads, invalid
containers/durations and unauthorized sends), Android testDebugUnitTest,
assembleDebug and lintDebug. Hold/release gestures and device codec behavior still
require a real-device check.
