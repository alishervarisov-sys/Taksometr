# Courier chat

## Release prerequisites

Deploy `courierChatLogin`, `courierChatBootstrap`, `courierChatOpen`,
`courierChatSend`, `courierChatRead`, `courierChatMute`, `courierChatPush`,
`courierChatRegisterDevice`, `courierChatUnregisterDevice`, Firestore rules and
the `courierChats(cityKey, members ARRAY_CONTAINS)` index before
distributing the Android update. Release APK signing/distribution is separate.
The existing `(default)` Firestore database is Standard edition.

On 2026-10-19, all seven chat Functions and Firestore rules were deployed to
`auva-70253`; the city/members index `CICAgJiH8YUK` was verified READY. All six callable
endpoints returned HTTP 403 / PERMISSION_DENIED for empty unauthenticated requests
without creating any production chat data. Existing remote-only indexes were
preserved (no forced deletion). Android APK 1.10.14 (versionCode 36) was published
on 2026-10-19 with the chat screens. All 32 JVM tests, lint and the release build
passed; its sideload signing certificate matches 1.10.13 for in-place updates.
Download: https://zakitaksometr.web.app/downloads/ZaKi-Taksometr-v1.10.14-release-SIGNED.apk
Real-device chat/push checks remain outstanding. The legacy profile security
limitation below remains unresolved by this deployment.

Chat shares the main application's Firebase UID session, never a caller-supplied
courier ID. Both SMS login and ordinary app password login establish that session;
Chats has no separate login/password form. The app password login uses the deployed
`courierChatLogin` endpoint before persisting its app session. Previously saved
legacy sessions without Firebase identity reauthenticate once through ordinary
app login. A missing city does not prevent app login; chat waits for city assignment.
These session/directory changes are included in published APK 1.10.15.
The compatible `courierChatLogin` change was deployed on 2026-10-19; its empty
unauthenticated request check returned HTTP 403 / PERMISSION_DENIED. The revised
client passed debug build, JVM tests and lint; chat emulator tests also cover
main app login before city assignment and selecting off-shift city colleagues.

City/media/push revision on 2026-10-19: all nine chat Functions and the updated
rules were deployed; the new cityKey/members index `CICAgJiWxIIK` was verified
READY. All eight callable endpoints rejected empty unauthenticated requests with
HTTP 403 / PERMISSION_DENIED. Android debug build, 32 JVM tests, lint and the
expanded isolated emulator suite passed. Media/voice/stickers were subsequently
distributed in Android APK 1.10.15 (versionCode 37) on 2026-10-20. All 32 JVM
tests, lint and the release build passed; its sideload signer matches 1.10.14.
Download: https://zakitaksometr.web.app/downloads/ZaKi-Taksometr-v1.10.15-release-SIGNED.apk
Both versioned/latest downloads passed full SHA-256 verification against the
signed local release. Real-device capture/playback/FCM checks remain outstanding.
The final compatibility update also preserves distinct same-name locations with
different unknown region labels and rejects inherited object-property names as
sticker IDs. Both checks passed the emulator suite before final function updates.

## Contract and limits

- `chat-city.ts` normalizes chat city labels without changing dispatch/profile
  fields. Production had separate rooms for “Бохтар (Курган-Тюбе)” and
  “Бохтар (город, Хатлонская область)”; both now resolve to `бохтар`.
  Only confirmed aliases are merged; unknown region/district suffixes remain
  part of city identity to avoid joining distinct same-name places.
- Private `courierChatCities` pins one existing room per canonical city. Bootstrap
  returns other same-city rooms as read-only history, preserving every original
  message. Archived-room sends fail explicitly. Private `courierChatProfiles`
  records the server-derived city key and exact source city. Rules invalidate
  canonical access immediately if the working-profile city changes.
- Direct rooms use canonical city identity plus two members; existing direct
  conversations are reused/backfilled with cityKey. New and published clients'
  city/members query variants are both tested and supported.
- `messages`: immutable server-written sender, text, time, increasing sequence.
  Writes are transactional/idempotent by sender + client request UUID.
  Text is trimmed and limited to 2000 characters; sends are throttled to 800 ms.
- Message `type`: TEXT (legacy default), PHOTO, VOICE or STICKER. Payload
  fingerprints prevent a retry ID from being reused with different media.
- `attachments/{messageId}` contains private base64 data separately from message
  listeners, with the same room access checks and server-only writes. No public
  download URLs or Storage bucket are introduced. Photos: JPEG envelope, <=200 KiB
  server limit; Android resizes to <=1280 px, removes EXIF/GPS and targets <=180 KiB.
  Voice: AAC/M4A envelope, 0.5–60 s, <=300 KiB; Android records mono at 32 kbit/s.
- Native `ZaKiStickers.kt` draws a helmeted courier mascot for six fixed IDs:
  ON_WAY, ARRIVED, DELIVERED, THANKS, HELP and READY (all prefixed `ZAKI_`).
- `receipts/{uid}`: monotonic bounded read sequence plus per-room mute flag.
  City receipts are private; a direct peer can read the other receipt.
- Live listeners load the latest 60 messages. Load previous expands by 60.
  Reads advance only while the chat screen is resumed. Failed sends retain draft.
- FCM notification + data targets all eligible canonical-city courier devices,
  excluding sender, muted and already-read recipients. Generic background previews
  avoid exposing message text after an offline logout; foreground previews are
  account-checked. Tapping either delivery path opens the corresponding room.
- `courierChatDevices` registers tokens at startup, token refresh and bootstrap;
  logout writes a tombstone to disable the old profile token fallback. Ownership
  checks prevent notifications crossing accounts on a shared phone.
- `courierChatPushDeliveries` tracks per-message/device delivery and leases;
  transient failures retry via the Firestore trigger, successful sends are retained,
  permanent invalid-token errors stop retrying. TTL removes delivery records after
  seven days. The `zaki_chat` Android channel has its own settings and the chat
  shows an enable-notifications action if the system/channel is disabled.
- City changes revoke reads of previous city rooms and direct rooms; a live
  working-profile listener refreshes Chats for the new city. A courier moved back to
  their old city can see that city's existing history again.
- Voice capture only starts on an explicit mic action with runtime permission;
  leaving/backgrounding cancels capture. A draft can be replayed, cancelled or
  sent. Playback uses audio focus and stops on pause; pending loads cannot start
  playback later in the background or over a new recording.
- No typing status, message deletion or moderation UI yet.
- “Написать курьеру” opens a searchable, alphabetically ordered directory of all
  eligible same-city couriers, including off-shift couriers. It refreshes from
  the server on opening and is accessible from the list and an open conversation.

## Security boundary requiring separate hardening

The repository's existing `users` policy publicly exposes legacy password
fields and permits broad legacy profile updates. Chat rules do not solve that
pre-existing identity/profile weakness: membership/city checks depend on those
profiles. Before a broad release, migrate legacy credential/profile reads and
admin writes to authenticated endpoints and restrict the users policy across
Android, web and desktop together. Chat Functions refuse anonymous callers,
blocked couriers and pending applications, but that does not replace this
cross-client identity migration.

## Verification

Local verification on 2026-10-19: backend TypeScript build and the isolated chat
emulator suite passed; Android debug build, all 32 existing JVM tests and lint
passed. Device scenarios below remain manual release checks; real FCM delivery
and visual appearance have not been verified on devices in this change.

From `firebase/functions`: `npm run test:chat:emulator`. It refuses any project
except isolated `demo-zaki-chat` and never sends SMS/FCM or signs real tokens.
From `android`: `./gradlew.bat testDebugUnitTest assembleDebug lintDebug`.

On two real devices before distribution:

1. Legacy courier: use ordinary app login, restart, reopen chat without an extra
   login form. SMS courier: open directly. An old local-only session returns to
   ordinary app login once; chat must never authenticate from a local ID alone.
2. Same city: common room is automatically present and pinned. Different city:
   no room/history/peers leak. A blocked/pending courier cannot open Chats.
3. Open a DM both ways simultaneously: one thread. Send, read and reopen:
   sequence, badge and double tick update on both phones.
4. Background the recipient, send a message, tap push: correct room opens.
   Check Android notification permission/channel settings and account switching.
5. Mute common room: no push for that recipient. Re-enable and check again.
6. Disconnect sender: draft survives failure; retry creates one message.
   Load more than 60 messages and verify previous-message loading.
7. Send while recipient's chat is backgrounded: must remain unread until resumed.
8. Change working city and refresh: old conversations disappear, new city room
   appears; blocked status revokes access. Check long names, long text,
   keyboard, small displays and system back navigation.
9. “Написать курьеру”: find/select a same-city colleague without a prior
   conversation, including off-shift couriers. Directory refresh reflects new,
   blocked and moved colleagues; other cities remain excluded.
10. Give two couriers the two recorded Bokhtar city labels: refresh Chats, verify
    one pinned room, mutual message visibility/push and read-only old-room history.
    Verify a genuinely different city cannot read metadata or attachments.
11. Send portrait/rotated/high-resolution photos: preview, compressed receipt,
    enlarged view and retry after network failure. Check no EXIF is retained.
12. Record, preview, cancel and send voice; deny mic permission, background during
    recording, interrupt playback with another audio app, and hit the 60 s limit.
    Verify no capture or deferred playback continues after leaving Chats.
13. Send all six ZaKi stickers. On a second phone confirm image, audio and sticker
    rendering, not just fallback text. Old APKs only show media fallback labels.
14. Background/close the recipient app with notifications enabled, open a push,
    then mute the room or switch/logout accounts. Retry transient push failures
    must not alert devices already successfully delivered to. No real-device
    FCM/audio/photo checks were executed by the isolated emulator test suite.


## Admin groups, inbox, moderation and faster Android opening

- [x] Chat authorization requires verified Firebase UID plus private chat/reviewer
  grant; an arbitrary legacy adminId or public role cannot impersonate an admin.
- [x] Each city's active grants participate automatically, including off-shift
  courier access to private messages with admins. Admin grants may scope cityKeys.
- [x] Web /chats subscribes to permitted city documents and own cityKey/member DMs;
  never queries courier-to-courier private chats. Messages/attachments stay private.
- [x] Scoped group bans affect sends and votes, preserve reading and contact with
  an admin, and can be reversed. Pin/unpin, delete, close poll actions are audited.
- [x] Poll counts update transactionally; repeated votes don't accumulate and
  changing a vote moves one count. Only the voter can read their individual record.
- [x] Admin web push has protected UID registration, generic previews, device
  deduplication/retry and independent logout suppression in the service worker.
- [x] Android retains the Home chat subscription on navigation; no FCM wait before
  bootstrap, lazy courier directory, preserved city-alias/history routing.
- [x] Publish updated Functions/rules (2026-10-20, auva-70253; all 16 functions).
- [x] Publish updated web admin and chat push worker (2026-10-20, zakitaksometr).
- [x] Publish the updated Android APK (1.10.16 / code 38, 2026-10-20).
- [ ] Confirm trusted admin Firebase account has enabled courierChatAdmins grant
  or existing reviewer grant. Confirm cityKeys are canonical; empty means all cities.
- [ ] On actual admin browser enable push, close tab and send from a courier in
  each assigned city and in a private DM. Check link, account switch and logout.
- [ ] On phones measure cold/warm opening, admin/courier replies, pin/unpin,
  remove already visible media, group ban/unban and poll voting/close/offline retry.
- [ ] Windows native notification support is separate from browser Web Push.


Local verification on 2026-10-20: demo-zaki-chat Functions/rules suite passed,
including old-route history migration and the real admin cityKey/members query.
Admin UI/session and service-worker tests passed. Android 32 JVM tests,
assembleDebug and lintDebug passed. No production data/test pushes, deploy,
release signing or installer publication were performed for this revision.


Server deployment on 2026-10-20: firebase deploy explicitly targeted the 16 chat
Functions and firestore:rules in auva-70253 and completed successfully. No indexes
were deleted or redeployed; existing cityKey/members indexes remain in use. All
15 callable endpoints were checked using empty unauthenticated POST requests and
returned 403 PERMISSION_DENIED. This check creates no messages or test push.
Admin Hosting, APK/desktop installers and private administrator grants were not
changed by this server-only deployment. Real authenticated device push checks
remain manual.


Web admin deployment on 2026-10-20: production Hosting release succeeded at
https://zakitaksometr.web.app, with /chats and bundle index-J35ue1cN.js. Build
used .verification/chat-admin-release then copied into Hosting without clearing
existing assets/downloads. All 11 local installer SHA-256 hashes were preserved.
Only Hosting was published; server Functions were already deployed separately.
Embedded Android/Windows assets and installer releases were not changed.


## Admin compressed media and delivery sharing — published 2026-10-20

- [x] Photo preview, JPEG compression <=1280 px / 200 KiB, source metadata removed.
- [x] Video preview, bounded MP4/WebM recording <=30 s / 650 KiB, audio preserved;
  cancel/background/unmount stop processing, unsupported media fail clearly.
- [x] Room-private attachments reused; server validates MIME/container, duration
  and size, and full 650 KiB binary fits Firestore in the emulator.
- [x] Delivery/map preview takes an order reference; server resolves projected
  data and enforces city scope. No phone/code/private note/full trail is shared.
- [x] Share entry points in delivery details and the busy courier map popup;
  explicit preview/send, no reassignment or automatic posting from a link.
- [x] Android shared order/map cards and private VideoView playback with cleanup.
- [x] Test browser: 525678 -> 92122 byte MP4, 640x360, decoded audio peak 0.1312;
  image JPEG 13592 bytes; cancelled processing rejected. Synthetic local inputs only.
- [x] Publish updated chat Functions and web panel (2026-10-20; 18 Functions,
  bundle index-CyN-be14.js). All 17 callable anonymous guards return 403.
- [x] Release updated Android APK for the new video and shared-card rendering (1.10.16).
- [ ] Test selected user phone videos, portrait input and Firefox/Safari support.
- [ ] Verify actual handset playback/audio interruption and map app choice.

Production verification: / and /chats return 200; published index-CyN-be14.js
matches the local release SHA-256, and the push worker matches its source.
All 12 installer SHA-256 hashes remain unchanged and download links return 200
with their expected file sizes. No production test messages, pushes or admin-grant
changes were made. APK and Windows installer publication were outside this deploy.

## Android 1.10.16 — published 2026-10-20

The signed APK (versionCode 38) includes fast chat reopening, administrator/group
features, polls, video playback and delivery/location cards. All 32 JVM tests,
`lintDebug` and `assembleRelease` passed. Package and signer match 1.10.15 for
in-place sideload updates. Download:
https://zakitaksometr.web.app/downloads/ZaKi-Taksometr-v1.10.16-release-SIGNED.apk
The versioned and latest downloads both returned HTTP 200 and matched the signed
local APK by size and SHA-256. Device checks above remain outstanding; publication
does not verify real FCM, handset playback or moderator/account flows.
