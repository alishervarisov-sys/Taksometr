# CRM, shift summaries and dispatcher contact

Released on 2026-10-10: Functions, Firestore rules/indexes, admin Hosting,
Android 1.10.9 (versionCode 31), and Windows 1.3.1. Install the updated APK on
each courier device to use the new courier screens. Keep the existing auth model.

Android: https://zakitaksometr.web.app/downloads/ZaKi-Taksometr-v1.10.9-release-SIGNED.apk
Windows: https://zakitaksometr.web.app/downloads/ZaKi-Admin-Windows-Setup-1.3.1.exe

The Android signer matches the existing 1.10.8 APK; install over it without
uninstalling. Deployment and build checks passed; the device flows below still
need a real-device check. Release does not enable mandatory upgrades.

## Admin

- Open Clients, edit a profile: name, color, tags, notes, saved addresses, terms.
  Check reload persistence and nine-digit/+992 phone grouping. Terms are written
  guidance; price is still set on each order.
- Mark a completed/cancelled delivery and taxi order. Verify row highlights and
  notes in Clients, Deliveries and Taxi; active orders have no mark editor.
- Edit the same profile in two browsers. The second stale save must report a
  conflict and preserve its draft. Cancel editing, refresh, then reopen to merge.
- Send a courier request. Check the header badge, linked order, reply, and
  resolved tab. With browser notification permission granted, test real FCM
  while all admin tabs are closed. Windows background toasts still monitor only
  balance requests; courier requests appear in the embedded panel when open.

## Android

- Open active meter, fixed-price order and history detail. The headset button
  opens contact; the dialer contains +992930309100 without a CALL_PHONE prompt.
- Send a request with internet. It must retain the correct order and courier.
  Simulate a lost reply and retry: one request is created. With no internet, a
  failed send retains the draft across closing the dialog and app restart.
- Reply from admin; check courier push, inbox, and "Обновить ответы" in the
  original order. A duplicate admin resolution must not create another reply.
- Toggle off/on/off with internet; check Profile → Итог смены и статистика по
  дням. Reopening the app on an active shift must not create another session.
- Leave a shift running across midnight or use emulator fixtures: day durations
  split at 00:00 Asia/Dushanbe. A delivery started yesterday and finished today
  belongs to today's summary. Cancelled deliveries contribute no earnings.
- Select an older day from the history list or day arrows; check duration,
  completed count, gross, recorded commission and earnings after commission.
  Before tracking began, duration says "Не учитывалось". During an ongoing shift
  the summary refreshes every minute. Offline summaries show an error and do
  not present old amounts as current data.
- Logout with internet closes the shift. Offline logout cannot guarantee a
  server-side close; the local app logs out after a bounded best-effort attempt.
  Use the explicit off-shift switch with internet to close work reliably.
