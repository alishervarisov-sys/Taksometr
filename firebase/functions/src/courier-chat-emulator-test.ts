import * as assert from "assert";
import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {createCourierChat, cityChatId, notifyChatMessage} from "./courier-chat";
import {createChatAdminService, notifyChatAdmins} from "./chat-admin";
import {chatCityKey} from "./chat-city";
import {parseChatContent} from "./chat-content";
import {createHash} from "crypto";

async function main() {
  const projectId = process.env.GCLOUD_PROJECT || "";
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && projectId === "demo-zaki-chat", "Only the isolated demo-zaki-chat emulator is allowed");
  admin.initializeApp({projectId});
  const db = admin.firestore(), chat = createCourierChat(db, async uid => `test-token-${uid}`);
  const context = (uid?: string) => ({auth: uid ? {uid, token: {}} : undefined}) as functions.https.CallableContext;
  for (const [id, city] of [["a", "Душанбе"], ["b", "Душанбе"], ["c", "Худжанд"], ["d", "Душанбе"]]) {
    await db.doc(`users/${id}`).set({role: "COURIER", city, name: id});
  }
  await db.doc("users/blocked").set({role: "COURIER", city: "Душанбе", isBlocked: true});
  await db.doc("users/pending").set({role: "COURIER", city: "Душанбе", selfRegistered: true, onboardingStatus: "PENDING"});
  const passwordHash = createHash("sha256").update("test-password").digest("hex");
  await db.doc("users/a").update({login: "courier-a", passwordHash});
  await db.doc("users/d").update({isOnShift: false});
  await db.doc("users/no-city").set({role: "COURIER", city: "", login: "no-city", passwordHash});
  assert.deepStrictEqual(await chat.login({login: "no-city", password: "test-password"}), {token: "test-token-no-city"}, "App login must work before a dispatcher assigns a city");
  await assert.rejects(chat.bootstrap({}, context("no-city")));
  await assert.rejects(chat.login({login: "courier-a", password: "wrong"}));
  assert.deepStrictEqual(await chat.login({login: "courier-a", password: "test-password", courierId: "b"}), {token: "test-token-a"});
  for (let n = 0; n < 10; n++) await assert.rejects(chat.login({login: "missing", password: "wrong"}));
  await assert.rejects(chat.login({login: "missing", password: "wrong"}), (err: any) => err.code === "resource-exhausted");
  await assert.rejects(chat.bootstrap({}, context()));
  await assert.rejects(chat.bootstrap({}, context("blocked")));
  await assert.rejects(chat.bootstrap({}, context("pending")));
  const [a, b] = await Promise.all([chat.bootstrap({}, context("a")), chat.bootstrap({}, context("b"))]);
  assert.strictEqual(a.cityChatId, b.cityChatId);
  assert.strictEqual(a.cityChatId, cityChatId(chatCityKey("Душанбе")));
  assert.deepStrictEqual(a.peers.map(p => p.id).sort(), ["b", "d"]);
  assert.ok(a.peers.some(p => p.id === "d"), "Off-shift colleagues remain selectable");
  const other = await chat.bootstrap({}, context("c"));
  assert.notStrictEqual(other.cityChatId, a.cityChatId);
  await assert.rejects(chat.open({peerId: "c"}, context("a")));
  await assert.rejects(chat.open({peerId: "a"}, context("a")));
  const [ab, ba] = await Promise.all([chat.open({peerId: "b"}, context("a")), chat.open({peerId: "a"}, context("b"))]);
  assert.strictEqual(ab.chatId, ba.chatId, "One deterministic DM even with concurrent opening");
  const send = {chatId: ab.chatId, messageId: "retry-1", text: "Привет"};
  await Promise.all([chat.send(send, context("a")), chat.send(send, context("a"))]);
  assert.strictEqual((await db.collection(`courierChats/${ab.chatId}/messages`).get()).size, 1);
  assert.strictEqual((await db.doc(`courierChats/${ab.chatId}`).get()).get("sequence"), 1);
  await assert.rejects(chat.send({...send, text: "Другой текст"}, context("a")));
  await assert.rejects(chat.send({...send, messageId: "other"}, context("d")));
  await assert.rejects(chat.send({...send, chatId: a.cityChatId}, context("c")));
  await assert.rejects(chat.send({...send, text: " "}, context("a")));
  await assert.rejects(chat.send({...send, text: "a".repeat(2001)}, context("a")));
  await db.doc("courierChatSendLimits/a").set({at: Date.now() + 60000});
  await assert.rejects(chat.send({...send, messageId: "flood"}, context("a")), (err: any) => err.code === "resource-exhausted");
  await chat.read({chatId: ab.chatId, sequence: 999}, context("b"));
  await chat.read({chatId: ab.chatId, sequence: 0}, context("b"));
  assert.strictEqual((await db.doc(`courierChats/${ab.chatId}/receipts/b`).get()).get("sequence"), 1, "Read receipts are bounded and monotonic");
  await chat.mute({chatId: ab.chatId, muted: true}, context("b"));
  await chat.read({chatId: ab.chatId, sequence: 1}, context("b"));
  assert.strictEqual((await db.doc(`courierChats/${ab.chatId}/receipts/b`).get()).get("muted"), true);
  await assert.rejects(chat.read({chatId: ab.chatId, sequence: 1}, context("d")));

  const token = (id: string) => [Buffer.from(JSON.stringify({alg: "none", typ: "JWT"})).toString("base64url"),
    Buffer.from(JSON.stringify({aud: projectId, iss: `https://securetoken.google.com/${projectId}`, sub: id, user_id: id,
      iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, firebase: {sign_in_provider: "custom"}})).toString("base64url"), ""].join(".");
  const rest = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents/`;
  const get = (path: string, uid?: string) => fetch(rest + path, {headers: uid ? {Authorization: `Bearer ${token(uid)}`} : {}});
  const messages = `courierChats/${ab.chatId}/messages/a_retry-1`;
  assert.strictEqual((await get(messages)).status, 403);
  assert.strictEqual((await get(messages, "a")).status, 200);
  assert.strictEqual((await get(messages, "b")).status, 200);
  for (const uid of ["c", "d", "blocked", "pending"]) assert.strictEqual((await get(messages, uid)).status, 403);
  assert.strictEqual((await get(`courierChats/${a.cityChatId}`, "a")).status, 200);
  assert.strictEqual((await get(`courierChats/${a.cityChatId}`, "c")).status, 403);
  const patch = await fetch(rest + messages, {method: "PATCH", headers: {Authorization: `Bearer ${token("a")}`, "Content-Type": "application/json"}, body: JSON.stringify({fields: {text: {stringValue: "forged"}}})});
  assert.strictEqual(patch.status, 403, "Even participants cannot forge messages directly");
  const query = await fetch(rest.slice(0, -1) + ":runQuery", {method: "POST", headers: {Authorization: `Bearer ${token("a")}`, "Content-Type": "application/json"}, body: JSON.stringify({structuredQuery: {
    from: [{collectionId: "courierChats"}], where: {compositeFilter: {op: "AND", filters: [
      {fieldFilter: {field: {fieldPath: "cityKey"}, op: "EQUAL", value: {stringValue: chatCityKey("Душанбе")}}},
      {fieldFilter: {field: {fieldPath: "members"}, op: "ARRAY_CONTAINS", value: {stringValue: "a"}}},
    ]}}}})});
  assert.strictEqual(query.status, 200, await query.text());
  const oldQuery = await fetch(rest.slice(0, -1) + ":runQuery", {method: "POST", headers: {Authorization: `Bearer ${token("a")}`, "Content-Type": "application/json"}, body: JSON.stringify({structuredQuery: {
    from: [{collectionId: "courierChats"}], where: {compositeFilter: {op: "AND", filters: [
      {fieldFilter: {field: {fieldPath: "city"}, op: "EQUAL", value: {stringValue: "Душанбе"}}},
      {fieldFilter: {field: {fieldPath: "members"}, op: "ARRAY_CONTAINS", value: {stringValue: "a"}}},
    ]}}}})});
  assert.strictEqual(oldQuery.status, 200, "Already published clients must retain their legacy room-list query");

  // Production regression: the same city had two different labels and rooms.
  const cityOne = "Бохтар (Курган-Тюбе)", cityTwo = "Бохтар (город, Хатлонская область)";
  assert.strictEqual(chatCityKey(cityOne), chatCityKey(cityTwo));
  assert.notStrictEqual(chatCityKey("Город (область 1)"), chatCityKey("Город (область 2)"), "Unknown same-name locations must not be merged");
  await db.doc("users/boh1").set({role: "COURIER", name: "Первый", city: cityOne});
  await db.doc("users/boh2").set({role: "COURIER", name: "Второй", city: cityTwo, isOnShift: false});
  const legacyIds = [cityChatId(cityOne), cityChatId(cityTwo)];
  for (let i = 0; i < legacyIds.length; i++) {
    await db.doc(`courierChats/${legacyIds[i]}`).set({kind: "CITY", city: i ? cityTwo : cityOne, title: "Старый чат", sequence: 1, members: []});
    await db.doc(`courierChats/${legacyIds[i]}/messages/old-message`).set({text: "Старая переписка", sequence: 1});
  }
  const [boh1, boh2] = await Promise.all([chat.bootstrap({}, context("boh1")), chat.bootstrap({}, context("boh2"))]);
  assert.strictEqual(boh1.cityChatId, boh2.cityChatId, "Aliases must join one shared room even on concurrent bootstrap");
  assert.ok(boh1.peers.some(peer => peer.id === "boh2"));
  assert.strictEqual(boh1.historyChatIds.length, 1, "Previous messages remain available as history");
  const oldRoute = db.doc(`courierChatCities/${createHash("sha256").update(chatCityKey(cityOne)).digest("hex")}`);
  await oldRoute.update({historyChatIds: admin.firestore.FieldValue.delete()});
  const migratedFast = await chat.bootstrap({includePeers: false}, context("boh1"));
  assert.strictEqual(migratedFast.historyChatIds.length, 1, "Optimized bootstrap must migrate existing production routes without losing old history");
  const common = {chatId: boh1.cityChatId, messageId: "city-text", text: "Привет всему городу"};
  await chat.send(common, context("boh1"));
  assert.strictEqual((await get(`courierChats/${boh1.cityChatId}/messages/boh1_city-text`, "boh2")).status, 200);
  assert.strictEqual((await get(`courierChats/${boh1.historyChatIds[0]}/messages/old-message`, "boh2")).status, 200);
  await assert.rejects(chat.send({...common, chatId: boh1.historyChatIds[0], messageId: "archived"}, context("boh1")));
  const directAliases = await chat.open({peerId: "boh2"}, context("boh1"));
  assert.ok(directAliases.chatId);

  const token1 = "test-boh2-phone-one-token-0123456789", token2 = "test-boh2-phone-two-token-0123456789";
  await db.doc("users/boh2").update({fcmToken: token1});
  await chat.registerDevice({fcmToken: token1}, context("boh2"));
  await chat.registerDevice({fcmToken: token2}, context("boh2"));
  await assert.rejects(chat.registerDevice({fcmToken: token1}, context()));
  const pushed: admin.messaging.Message[] = [];
  const fakePush = async (payload: admin.messaging.Message) => { pushed.push(payload); return "fake-message"; };
  const commonMessage = await db.doc(`courierChats/${boh1.cityChatId}/messages/boh1_city-text`).get();
  await notifyChatMessage(db, boh1.cityChatId, commonMessage, fakePush);
  assert.strictEqual(pushed.length, 2, "Both recipient devices, even off-shift and with another city label, receive a push");
  assert.ok(pushed.every(payload => payload.notification?.body && payload.data?.courierId === "boh2" && payload.android?.notification?.channelId === "zaki_chat"));
  await notifyChatMessage(db, boh1.cityChatId, commonMessage, fakePush);
  assert.strictEqual(pushed.length, 2, "Trigger retries must not notify twice");
  async function nextCity(id: string, content: any) {
    await db.doc("courierChatSendLimits/boh1").set({at: 0});
    await chat.send({chatId: boh1.cityChatId, messageId: id, ...content}, context("boh1"));
    return db.doc(`courierChats/${boh1.cityChatId}/messages/boh1_${id}`).get();
  }
  await chat.mute({chatId: boh1.cityChatId, muted: true}, context("boh2"));
  await notifyChatMessage(db, boh1.cityChatId, await nextCity("muted", {text: "Без звука"}), fakePush);
  assert.strictEqual(pushed.length, 2);
  await chat.mute({chatId: boh1.cityChatId, muted: false}, context("boh2"));
  const seen = await nextCity("seen", {text: "Уже прочитано"});
  await chat.read({chatId: boh1.cityChatId, sequence: seen.get("sequence")}, context("boh2"));
  await notifyChatMessage(db, boh1.cityChatId, seen, fakePush);
  assert.strictEqual(pushed.length, 2);
  const transient = await nextCity("retry-push", {text: "Повторить пуш"});
  let failedOnce = false;
  await assert.rejects(notifyChatMessage(db, boh1.cityChatId, transient, async payload => {
    if (!failedOnce) { failedOnce = true; throw Object.assign(new Error("simulated"), {code: "messaging/server-unavailable"}); }
    return fakePush(payload);
  }));
  await notifyChatMessage(db, boh1.cityChatId, transient, fakePush);
  assert.strictEqual(pushed.length, 4, "Only the failed device retries; successful delivery is retained");
  // Signing out/switching accounts must not expose a previous account's preview.
  await chat.registerDevice({fcmToken: token1}, context("boh1"));
  await notifyChatMessage(db, boh1.cityChatId, await nextCity("account-switched", {text: "Только второму устройству"}), fakePush);
  assert.strictEqual(pushed.length, 5);
  await chat.unregisterDevice({fcmToken: token2}, context("boh1"));
  await notifyChatMessage(db, boh1.cityChatId, await nextCity("wrong-logout", {text: "Чужой выход не отключает устройство"}), fakePush);
  assert.strictEqual(pushed.length, 6);
  await chat.unregisterDevice({fcmToken: token2}, context("boh2"));
  await notifyChatMessage(db, boh1.cityChatId, await nextCity("logout", {text: "Вышедшее устройство не получает пуш"}), fakePush);
  assert.strictEqual(pushed.length, 6);
  assert.ok(pushed.every(payload => payload.notification?.body !== payload.data?.body), "Background system previews contain no private message text");
  assert.strictEqual((await get("courierChatProfiles/boh2", "boh2")).status, 403);

  const jpeg = Buffer.concat([Buffer.from([255, 216]), Buffer.alloc(20), Buffer.from([255, 217])]).toString("base64");
  const audio = Buffer.from([0, 0, 0, 24, ...Buffer.from("ftypisom"), 0, 0, 0, 0, ...Buffer.from("isommp42")]).toString("base64");
  const photo = await nextCity("photo", {type: "PHOTO", base64: jpeg});
  assert.strictEqual(photo.get("type"), "PHOTO");
  assert.strictEqual(photo.get("base64"), undefined, "Attachments do not inflate message subscriptions");
  const attachmentPath = `courierChats/${boh1.cityChatId}/attachments/${photo.id}`;
  assert.strictEqual((await get(attachmentPath, "boh2")).status, 200);
  assert.strictEqual((await get(attachmentPath, "c")).status, 403);
  assert.strictEqual((await get(attachmentPath)).status, 403);
  await nextCity("voice", {type: "VOICE", base64: audio, durationMs: 1200});
  await nextCity("sticker", {type: "STICKER", stickerId: "ZAKI_DELIVERED"});
  for (const stickerId of ["ZAKI_ADMIN_ACCEPTED", "ZAKI_ADMIN_CHECKING", "ZAKI_ADMIN_WAIT", "ZAKI_ADMIN_CONTACT", "ZAKI_ADMIN_THANKS", "ZAKI_ADMIN_SHIFT"]) {
    assert.throws(() => parseChatContent({type: "STICKER", stickerId}), 'Courier cannot use administrator stickers');
    assert.match(parseChatContent({type: "STICKER", stickerId}, true).text, /^ZaKi Админ/);
  }
  assert.throws(() => parseChatContent({type: "PHOTO", base64: "not-a-photo"}));
  assert.throws(() => parseChatContent({type: "PHOTO", base64: Buffer.alloc(201 * 1024).toString("base64")}));
  assert.throws(() => parseChatContent({type: "VOICE", base64: audio, durationMs: 60001}));
  assert.throws(() => parseChatContent({type: "VOICE", base64: jpeg, durationMs: 1200}));
  assert.throws(() => parseChatContent({type: "STICKER", stickerId: "FAKE"}));
  for (const stickerId of ["__proto__", "constructor", "toString"]) assert.throws(() => parseChatContent({type: "STICKER", stickerId}));
  await assert.rejects(chat.send({chatId: boh1.cityChatId, messageId: "photo", type: "STICKER", stickerId: "ZAKI_READY"}, context("boh1")));
  await db.doc("users/b").update({city: "Худжанд"});
  assert.strictEqual((await get(messages, "b")).status, 403, "City changes revoke access to old chats");
  await assert.rejects(chat.send({...send, messageId: "peer-moved"}, context("a")));
  await db.doc("users/a").update({isBlocked: true});
  assert.strictEqual((await get(messages, "a")).status, 403);
  await assert.rejects(chat.send(send, context("a")));
  // Admins use a private Firebase-UID grant, never the legacy browser adminId.
  const panel = createChatAdminService(db);
  await db.doc("courierReviewAdmins/admin-all").set({enabled: true, name: "Админ ZaKi"});
  await db.doc("courierChatAdmins/admin-city").set({enabled: true, name: "Админ Душанбе", cityKeys: [chatCityKey("Душанбе")]});
  await db.doc("users/fake-admin").set({role: "ADMIN", city: "Душанбе"});
  await db.doc("users/new-courier").set({role: "COURIER", city: "Душанбе", name: "Курьер"});
  for (const who of [undefined, "fake-admin", "new-courier"]) await assert.rejects(panel.bootstrap({adminId: "SUPER_ADMIN"}, context(who)));
  const directory = await chat.bootstrap({includePeers: false}, context("new-courier"));
  assert.strictEqual(directory.peers.length, 0, "Fast opening does not load the entire courier directory");
  assert.strictEqual(directory.admins.length, 2, "City admins are available to every courier");
  const metadata = await panel.bootstrap({}, context("admin-all"));
  const scoped = await panel.bootstrap({}, context("admin-city"));
  assert.ok(metadata.cityIds.includes(directory.cityChatId));
  assert.ok(scoped.cityKeys.every(key => key === chatCityKey("Душанбе")));
  const cityRoom = directory.cityChatId;
  const adminMessage = {chatId: cityRoom, messageId: "admin-message", text: "Объявление"};
  for (const stickerId of ["ZAKI_ADMIN_ACCEPTED", "ZAKI_ADMIN_CHECKING", "ZAKI_ADMIN_WAIT", "ZAKI_ADMIN_CONTACT", "ZAKI_ADMIN_THANKS", "ZAKI_ADMIN_SHIFT"]) {
    const payload = {chatId: cityRoom, messageId: stickerId, type: "STICKER", stickerId};
    await panel.send(payload, context("admin-all"));
    const saved = await db.doc(`courierChats/${cityRoom}/messages/admin-all_${stickerId}`).get();
    assert.strictEqual(saved.get("stickerId"), stickerId);
    assert.strictEqual(saved.get("senderAdmin"), true);
    assert.strictEqual((await get(saved.ref.path, "new-courier")).status, 200);
    await assert.rejects(chat.send(payload, context("new-courier")));
  }
  await Promise.all([panel.send(adminMessage, context("admin-all")), panel.send(adminMessage, context("admin-all"))]);
  const adminMessageId = "admin-all_admin-message";
  assert.strictEqual((await get(`courierChats/${cityRoom}/messages/${adminMessageId}`, "new-courier")).status, 200);
  assert.strictEqual((await get(`courierChats/${cityRoom}`, "admin-city")).status, 200);
  assert.strictEqual((await get(`courierChats/${other.cityChatId}`, "admin-city")).status, 403);
  assert.strictEqual((await get(`courierChats/${ab.chatId}/messages/a_retry-1`, "admin-all")).status, 403, "Admins cannot read private courier-to-courier conversations");
  await assert.rejects(panel.send({...adminMessage, chatId: other.cityChatId}, context("admin-city")));
  await panel.moderate({chatId: cityRoom, action: "PIN", messageId: adminMessageId}, context("admin-city"));
  assert.strictEqual((await db.doc(`courierChats/${cityRoom}`).get()).get("pinned.id"), adminMessageId);
  await panel.moderate({chatId: cityRoom, action: "BLOCK", courierId: "new-courier"}, context("admin-city"));
  await assert.rejects(chat.send({chatId: cityRoom, messageId: "blocked", text: "Нет"}, context("new-courier")));
  const dm = await chat.open({peerId: "admin-all"}, context("new-courier"));
  assert.strictEqual((await panel.open({courierId: "new-courier"}, context("admin-all"))).chatId, dm.chatId);
  await chat.send({chatId: dm.chatId, messageId: "ask", text: "Нужна помощь"}, context("new-courier"));
  assert.strictEqual((await get(`courierChats/${dm.chatId}/messages/new-courier_ask`, "admin-all")).status, 200);
  assert.strictEqual((await get(`courierChats/${dm.chatId}/messages/new-courier_ask`, "admin-city")).status, 403);
  const adminRoomQuery = await fetch(rest.slice(0, -1) + ":runQuery", {method: "POST", headers: {Authorization: `Bearer ${token("admin-all")}`, "Content-Type": "application/json"}, body: JSON.stringify({structuredQuery: {
    from: [{collectionId: "courierChats"}], where: {compositeFilter: {op: "AND", filters: [
      {fieldFilter: {field: {fieldPath: "cityKey"}, op: "EQUAL", value: {stringValue: chatCityKey("Душанбе")}}},
      {fieldFilter: {field: {fieldPath: "members"}, op: "ARRAY_CONTAINS", value: {stringValue: "admin-all"}}},
    ]}}}})});
  assert.strictEqual(adminRoomQuery.status, 200, await adminRoomQuery.text());
  await panel.send({chatId: dm.chatId, messageId: "reply", text: "Поможем"}, context("admin-all"));
  await panel.read({chatId: dm.chatId, sequence: 9999}, context("admin-all"));
  assert.strictEqual((await db.doc(`courierChats/${dm.chatId}/receipts/admin-all`).get()).get("sequence"), 2);
  await panel.send({chatId: cityRoom, messageId: "poll", type: "POLL", question: "Когда встреча?", options: ["Утром", "Вечером"]}, context("admin-all"));
  const pollPath = `courierChats/${cityRoom}/messages/admin-all_poll`;
  const vote = {chatId: cityRoom, messageId: "admin-all_poll", option: 0};
  await assert.rejects(panel.vote(vote, context("new-courier")), "Blocked members cannot vote in the group");
  await panel.moderate({chatId: cityRoom, action: "UNBLOCK", courierId: "new-courier"}, context("admin-city"));
  await Promise.all([panel.vote(vote, context("new-courier")), panel.vote(vote, context("new-courier"))]);
  assert.deepStrictEqual((await db.doc(pollPath).get()).get("poll.counts"), [1, 0]);
  await panel.vote({...vote, option: 1}, context("new-courier"));
  assert.deepStrictEqual((await db.doc(pollPath).get()).get("poll.counts"), [0, 1]);
  assert.strictEqual((await get(`${pollPath}/votes/new-courier`, "new-courier")).status, 200);
  assert.strictEqual((await get(`${pollPath}/votes/new-courier`, "admin-all")).status, 403, "Other participants cannot read an individual's vote");
  await panel.moderate({chatId: cityRoom, action: "CLOSE_POLL", messageId: "admin-all_poll"}, context("admin-city"));
  await assert.rejects(panel.vote(vote, context("new-courier")));
  await assert.rejects(chat.send({chatId: cityRoom, messageId: "fake-poll", type: "POLL", question: "?", options: ["a", "b"]}, context("new-courier")));
  assert.throws(() => parseChatContent({type: "POLL", question: "?", options: ["a", "a"]}));
  await panel.moderate({chatId: cityRoom, action: "DELETE", messageId: adminMessageId}, context("admin-all"));
  assert.strictEqual((await db.doc(`courierChats/${cityRoom}`).get()).get("pinned"), null);
  assert.strictEqual((await db.doc(`courierChats/${cityRoom}/messages/${adminMessageId}`).get()).get("deleted"), true);
  const adminPushes: admin.messaging.Message[] = [];
  for (const who of ["admin-all", "admin-city"]) await panel.registerDevice({token: `test-web-push-${who}-1234567890`}, context(who));
  const fakeAdminPush = async (payload: admin.messaging.Message) => {adminPushes.push(payload); return "ok";};
  const ask = await db.doc(`courierChats/${dm.chatId}/messages/new-courier_ask`).get();
  await notifyChatAdmins(db, dm.chatId, ask, fakeAdminPush);
  await notifyChatAdmins(db, dm.chatId, ask, fakeAdminPush);
  assert.strictEqual(adminPushes.length, 1, "Private push goes only to the recipient, retries are deduplicated");
  const groupMessage = await db.doc(pollPath).get();
  await notifyChatAdmins(db, cityRoom, groupMessage, fakeAdminPush);
  assert.strictEqual(adminPushes.length, 2, "A group message notifies the city's admin, excluding its author");
  // Compressed admin media stays in room-private attachments, never in message lists.
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(650 * 1024 - 4)]).toString("base64");
  const adminVideo = {chatId: cityRoom, messageId: "video", type: "VIDEO", mime: "video/webm", base64: webm, durationMs: 30000};
  await panel.send(adminVideo, context("admin-all"));
  const videoPath = `courierChats/${cityRoom}/attachments/admin-all_video`;
  assert.strictEqual((await get(videoPath, "new-courier")).status, 200, "The maximum bounded video fits an actual Firestore document");
  assert.strictEqual((await get(videoPath, "c")).status, 403);
  assert.strictEqual((await db.doc(`courierChats/${cityRoom}/messages/admin-all_video`).get()).get("base64"), undefined);
  await assert.rejects(panel.send({...adminVideo, messageId: "over-duration", durationMs: 30001}, context("admin-all")));
  assert.throws(() => parseChatContent({...adminVideo, base64: Buffer.alloc(651 * 1024).toString("base64")}));
  assert.throws(() => parseChatContent({...adminVideo, mime: "video/mp4"}));
  await db.doc("courierChatSendLimits/new-courier").delete();
  await chat.send(adminVideo, context("new-courier"));
  await chat.send(adminVideo, context("new-courier"));
  const courierVideoPath = `courierChats/${cityRoom}/attachments/new-courier_video`;
  assert.strictEqual((await get(courierVideoPath, "admin-all")).status, 200);
  assert.strictEqual((await get(courierVideoPath, "c")).status, 403);
  await assert.rejects(chat.send({...adminVideo, messageId: "bad-duration", durationMs: 30001}, context("new-courier")));
  await assert.rejects(chat.send({...adminVideo, messageId: "bad-container", mime: "video/mp4"}, context("new-courier")));
  await assert.rejects(chat.send({...adminVideo, messageId: "anonymous"}, context()));
  await assert.rejects(chat.send({...adminVideo, messageId: "blocked"}, context("blocked")));
  const gpsAt = Date.now();
  await db.doc("users/share-courier").set({role: "COURIER", city: "Душанбе", name: "На маршруте", phone: "private-phone", lastLocation: {latitude: 38.56, longitude: 68.78, timestamp: gpsAt}});
  await db.doc("deliveries/share-order").set({courierId: "share-courier", courierName: "На маршруте", status: "IN_PROGRESS", createdAt: Date.now(), cost: 24,
    pickup: {latitude: 38.55, longitude: 68.77, address: "Ресторан"}, destination: {latitude: 38.57, longitude: 68.79, address: "Клиент"},
    clientPhone: "private-phone", recipientCode: "private-code", comment: "private-note", route: [{latitude: 38.5, longitude: 68.7}]});
  await db.doc("deliveries/foreign-order").set({courierId: "c", createdAt: Date.now(), status: "IN_PROGRESS"});
  await db.doc("deliveries/unscoped-order").set({courierId: "", createdAt: Date.now(), status: "PENDING"});
  const selection = {chatId: cityRoom, deliveryId: "share-order", type: "ORDER"};
  const orderPreview = await panel.deliveryPreview(selection, context("admin-city"));
  assert.strictEqual(orderPreview.share?.pickup?.address, "Ресторан");
  for (const secret of ["private-phone", "private-code", "private-note", '"route"']) assert.ok(!JSON.stringify(orderPreview).includes(secret), "Only whitelisted order fields can be shared");
  await panel.send({...selection, messageId: "order", share: {clientPhone: "forged"}}, context("admin-city"));
  const orderPath = `courierChats/${cityRoom}/messages/admin-city_order`;
  assert.strictEqual((await db.doc(orderPath).get()).get("type"), "ORDER");
  assert.strictEqual((await db.doc(orderPath).get()).get("share.clientPhone"), undefined);
  const location = {...selection, type: "LOCATION", source: "COURIER", latitude: 0, longitude: 0};
  const locationPreview = await panel.deliveryPreview(location, context("admin-city"));
  assert.strictEqual(locationPreview.share?.point?.latitude, 38.56, "GPS is resolved on the server, not trusted from the client");
  assert.strictEqual(locationPreview.share?.point?.timestamp, gpsAt);
  await panel.send({...location, messageId: "location"}, context("admin-city"));
  await db.doc("users/share-courier").update({lastLocation: {latitude: 38.6, longitude: 68.8, timestamp: Date.now()}});
  await panel.send({...location, messageId: "location"}, context("admin-city"));
  assert.strictEqual((await db.doc(`courierChats/${cityRoom}/messages/admin-city_location`).get()).get("share.point.latitude"), 38.56, "Retry preserves the original location snapshot");
  await assert.rejects(panel.deliveryPreview({...selection, deliveryId: "foreign-order"}, context("admin-all")));
  await assert.rejects(panel.deliveryPreview({...selection, deliveryId: "unscoped-order"}, context("admin-city")));
  await assert.rejects(panel.deliveryPreview({...location, source: "ARBITRARY"}, context("admin-city")));
  await assert.rejects(panel.deliveryPreview(selection, context("new-courier")));
  const shareOptions = await panel.deliveryOptions({chatId: cityRoom}, context("admin-city"));
  assert.ok(shareOptions.deliveries.some(row => row?.id === "share-order"));
  assert.ok(shareOptions.deliveries.every(row => row?.id !== "foreign-order" && row?.id !== "unscoped-order"));
  await panel.moderate({chatId: cityRoom, action: "DELETE", messageId: "admin-city_order"}, context("admin-city"));
  assert.strictEqual((await db.doc(orderPath).get()).get("share"), undefined, "Deletion removes the shared card too");
  await panel.moderate({chatId: cityRoom, action: "DELETE", messageId: "admin-all_video"}, context("admin-all"));
  assert.strictEqual((await db.doc(videoPath).get()).exists, false, "Removing a video removes its private attachment");
  console.log("Admin media/share checks passed: bounded video, private attachments, trusted order/GPS snapshots, city scope, retries and deletion.");
  await panel.registerDevice({token: "test-web-push-admin-all-1234567890", enabled: false}, context("admin-all"));
  await db.doc("courierChatAdmins/admin-city").set({enabled: false});
  await assert.rejects(panel.bootstrap({}, context("admin-city")));
  assert.strictEqual((await get(`courierChats/${cityRoom}`, "admin-city")).status, 403);
  for (const path of ["courierChatAdmins/admin-city", "courierReviewAdmins/admin-all"]) assert.strictEqual((await get(path, "admin-all")).status, 403);
  console.log("Admin chat checks passed: protected identity/city scopes, private DMs, moderation, polls, votes, fast bootstrap and isolated/deduplicated push.");
  console.log("Chat checks passed: city separation, identity, membership, concurrency, idempotency, rate limits, read receipts, mute, real rules and client query.");
  await admin.app().delete();
}
main().catch(err => { console.error(err); process.exitCode = 1; });
