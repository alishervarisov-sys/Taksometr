import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {createHash} from "crypto";
import {chatCityKey, chatCityTitle} from "./chat-city";
import {findChatAdmin, listChatAdmins, chatAdminInCity} from "./chat-admin-access";
import {parseChatContent} from "./chat-content";

const error = (message: string): never => { throw new functions.https.HttpsError("permission-denied", message); };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const cityChatId = (city: string) => `city-${hash(city)}`;
const validId = (value: unknown): string => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(value)) return error("Некорректный идентификатор");
  return value;
};
export function createCourierChat(db: admin.firestore.Firestore, createToken: (uid: string) => Promise<string> = uid => admin.auth().createCustomToken(uid)) {
  async function courier(uid?: string, requireCity = true) {
    if (!uid) return error("Войдите заново, чтобы открыть чат");
    const doc = await db.doc(`users/${validId(uid)}`).get();
    if (!doc.exists || doc.get("role") !== "COURIER" || doc.get("isBlocked") === true ||
      (doc.get("selfRegistered") === true && doc.get("onboardingStatus") !== "APPROVED")) return error("Чат недоступен");
    if (requireCity && (typeof doc.get("city") !== "string" || !doc.get("city").trim())) return error("Попросите диспетчера указать ваш город");
    return doc;
  }
  async function access(chatId: string, uid: string) {
    const user = await courier(uid);
    const room = await db.doc(`courierChats/${validId(chatId)}`).get();
    if (!room.exists || chatCityKey(room.get("city")) !== chatCityKey(user.get("city")) ||
      (room.get("kind") !== "CITY" && !(room.get("members") || []).includes(uid))) return error("Переписка недоступна");
    return {user, room};
  }
  async function login(data: any) {
    if (typeof data?.login !== "string" || typeof data?.password !== "string" || data.login.length > 100 || data.password.length > 200) return error("Неверный логин или пароль");
    const rate = db.doc(`courierChatLoginLimits/${hash(data.login)}`);
    await db.runTransaction(async tx => {
      const doc = await tx.get(rate), now = Date.now();
      const count = doc.get("until") > now ? (doc.get("count") || 0) : 0;
      if (count >= 10) throw new functions.https.HttpsError("resource-exhausted", "Повторите вход через 15 минут");
      tx.set(rate, {count: count + 1, until: count ? doc.get("until") : now + 900000});
    });
    const docs = await db.collection("users").where("login", "==", data.login).limit(2).get();
    const user = docs.docs[0];
    if (docs.size !== 1 || user.get("passwordHash") !== hash(data.password)) return error("Неверный логин или пароль");
    await courier(user.id, false);
    return {token: await createToken(user.id)};
  }
  async function registerDevice(data: any, context: functions.https.CallableContext) {
    const user = await courier(context.auth?.uid, false);
    const token = data?.fcmToken;
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) throw new functions.https.HttpsError("invalid-argument", "Некорректное устройство");
    await db.doc(`courierChatDevices/${hash(token)}`).set({courierId: user.id, token, updatedAt: Date.now()});
    return {ok: true};
  }
  async function unregisterDevice(data: any, context: functions.https.CallableContext) {
    const user = await courier(context.auth?.uid, false), token = data?.fcmToken;
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) throw new functions.https.HttpsError("invalid-argument", "Некорректное устройство");
    const ref = db.doc(`courierChatDevices/${hash(token)}`);
    await db.runTransaction(async tx => {
      const device = await tx.get(ref);
      if (device.exists ? device.get("courierId") === user.id : user.get("fcmToken") === token) {
        // Keep a tombstone so legacy users.fcmToken cannot revive the subscription.
        tx.set(ref, {courierId: "", token: "", updatedAt: Date.now()});
      }
    });
    return {ok: true};
  }
  async function bootstrap(data: any, context: functions.https.CallableContext) {
    const user = await courier(context.auth?.uid), city = user.get("city") as string;
    const cityKey = chatCityKey(city);
    const profile = await db.doc(`courierChatProfiles/${user.id}`).get();
    if (profile.get("city") !== city || profile.get("cityKey") !== cityKey) await profile.ref.set({city, cityKey});
    if (data?.fcmToken) await registerDevice(data, context);
    const route = db.doc(`courierChatCities/${hash(cityKey)}`);
    const routing = await route.get();
    const needsHistory = !routing.exists || !Array.isArray(routing.get("historyChatIds"));
    const [cityRooms, peers, directs, admins] = await Promise.all([
      needsHistory ? db.collection("courierChats").where("kind", "==", "CITY").get() : Promise.resolve(null),
      data?.includePeers === false ? Promise.resolve(null) : db.collection("users").where("role", "==", "COURIER").get(),
      profile.get("cityKey") === cityKey ? Promise.resolve(null) : db.collection("courierChats").where("members", "array-contains", user.id).get(),
      listChatAdmins(db, cityKey),
    ]);
    const histories = (cityRooms?.docs || []).filter(doc => chatCityKey(doc.get("city")) === cityKey).sort((a, b) => a.id.localeCompare(b.id));
    let roomId = histories[0]?.id || cityChatId(cityKey);
    await db.runTransaction(async tx => {
      const routing = await tx.get(route);
      if (routing.exists) roomId = routing.get("chatId");
      const ref = db.doc(`courierChats/${roomId}`), room = await tx.get(ref);
      if (!routing.exists) tx.set(route, {chatId: roomId, cityKey, historyChatIds: histories.filter(doc => doc.id !== roomId).map(doc => doc.id)});
      if (routing.exists && needsHistory) tx.update(route, {historyChatIds: histories.filter(doc => doc.id !== roomId).map(doc => doc.id)});
      if (!room.exists) tx.set(ref, {kind: "CITY", city, cityKey, title: `Курьеры · ${chatCityTitle(cityKey, city)}`, members: [], sequence: 0, updatedAt: 0, lastText: ""});
      else if (room.get("cityKey") !== cityKey) tx.update(ref, {cityKey, title: `Курьеры · ${chatCityTitle(cityKey, city)}`});
    });
    const legacyRooms = [...histories, ...(directs?.docs || []).filter(doc => chatCityKey(doc.get("city")) === cityKey)].filter(doc => doc.get("cityKey") !== cityKey);
    for (let at = 0; at < legacyRooms.length; at += 400) {
      const batch = db.batch();
      legacyRooms.slice(at, at + 400).forEach(doc => batch.update(doc.ref, {cityKey}));
      await batch.commit();
    }
    return {cityChatId: roomId, city, cityKey, historyChatIds: !needsHistory ? routing.get("historyChatIds") || [] : histories.filter(doc => doc.id !== roomId).map(doc => doc.id),
      admins: admins.map(actor => ({id: actor.id, name: actor.name, admin: true})),
      peers: (peers?.docs || []).filter(doc => doc.id !== user.id && chatCityKey(doc.get("city")) === cityKey && doc.get("isBlocked") !== true &&
      (doc.get("selfRegistered") !== true || doc.get("onboardingStatus") === "APPROVED"))
      .map(doc => ({id: doc.id, name: doc.get("name") || "Курьер"}))};
  }
  async function open(data: any, context: functions.https.CallableContext) {
    const user = await courier(context.auth?.uid), peerId = validId(data?.peerId);
    const administrator = await findChatAdmin(db, peerId);
    const peer = administrator ? null : await courier(peerId);
    const cityKey = chatCityKey(user.get("city"));
    if (user.id === peerId || (administrator ? !chatAdminInCity(administrator, cityKey) : cityKey !== chatCityKey(peer!.get("city")))) return error("Выберите курьера своего города");
    const members = [user.id, peerId].sort();
    // Include the city: moving away and returning never exposes another city's chat.
    const existing = await db.collection("courierChats").where("members", "array-contains", user.id).get();
    const legacy = existing.docs.filter(doc => chatCityKey(doc.get("city")) === cityKey && doc.get("members")?.length === 2 && doc.get("members").includes(peerId))
      .sort((a, b) => a.id.localeCompare(b.id))[0];
    const ref = legacy?.ref || db.doc(`courierChats/dm-${hash(JSON.stringify([cityKey, ...members]))}`);
    await db.runTransaction(async tx => {
      if (!(await tx.get(ref)).exists) tx.set(ref, {kind: "DIRECT", city: user.get("city"), cityKey, members,
        names: {[user.id]: user.get("name") || "Курьер", [peerId]: administrator?.name || peer?.get("name") || "Курьер"}, sequence: 0, updatedAt: 0, lastText: ""});
      else tx.update(ref, {cityKey});
    });
    return {chatId: ref.id};
  }
  async function send(data: any, context: functions.https.CallableContext) {
    const uid = context.auth?.uid || "", chatId = validId(data?.chatId), messageId = validId(data?.messageId);
    const {user, room} = await access(chatId, uid);
    if (room.get("kind") === "DIRECT") {
      const peerId = (room.get("members") as string[]).find(id => id !== uid);
      const administrator = peerId ? await findChatAdmin(db, peerId) : null;
      const peer = administrator ? null : await courier(peerId);
      if (administrator ? !chatAdminInCity(administrator, user.get("city")) : chatCityKey(peer!.get("city")) !== chatCityKey(user.get("city"))) return error("Курьер больше не работает в вашем городе");
    }
    if (room.get("kind") === "CITY") {
      const route = await db.doc(`courierChatCities/${hash(chatCityKey(room.get("city")))}`).get();
      if (route.exists && route.get("chatId") !== chatId) throw new functions.https.HttpsError("failed-precondition", "Общий чат города объединён. Обновите приложение и откройте общий чат заново");
    }
    const content = parseChatContent(data), text = content.text;
    if (content.type === "POLL") return error("Это сообщение может отправить администратор");
    const ref = room.ref.collection("messages").doc(`${uid}_${messageId}`);
    await db.runTransaction(async tx => {
      const [current, existing, throttle] = await Promise.all([tx.get(room.ref), tx.get(ref), tx.get(db.doc(`courierChatSendLimits/${uid}`))]);
      if ((current.get("blockedIds") || []).includes(uid)) return error("Администратор ограничил отправку сообщений в эту группу");
      if (existing.exists) {
        if (existing.get("fingerprint") ? existing.get("fingerprint") !== content.fingerprint : existing.get("text") !== text) return error("Идентификатор сообщения уже использован");
        return;
      }
      const now = Date.now();
      if (now - (throttle.get("at") || 0) < 800) throw new functions.https.HttpsError("resource-exhausted", "Подождите секунду перед отправкой");
      const sequence = (current.get("sequence") || 0) + 1;
      tx.set(ref, {senderId: uid, senderName: user.get("name") || "Курьер", text, type: content.type, stickerId: content.stickerId,
        durationMs: content.durationMs, attachmentId: content.attachment ? ref.id : "", fingerprint: content.fingerprint, createdAt: now, sequence});
      if (content.attachment) tx.set(room.ref.collection("attachments").doc(ref.id), content.attachment);
      tx.update(room.ref, {sequence, lastText: text, lastSenderId: uid, updatedAt: now});
      tx.set(db.doc(`courierChatSendLimits/${uid}`), {at: now});
    });
    return {messageId: ref.id};
  }
  async function read(data: any, context: functions.https.CallableContext) {
    const uid = context.auth?.uid || "", {room} = await access(validId(data?.chatId), uid);
    const sequence = Number(data.sequence);
    if (!Number.isSafeInteger(sequence) || sequence < 0) return error("Некорректная отметка прочтения");
    const ref = room.ref.collection("receipts").doc(uid);
    await db.runTransaction(async tx => {
      const [current, receipt] = await Promise.all([tx.get(room.ref), tx.get(ref)]);
      tx.set(ref, {sequence: Math.max(receipt.get("sequence") || 0, Math.min(sequence, current.get("sequence") || 0)), muted: receipt.get("muted") === true});
    });
    return {ok: true};
  }
  async function mute(data: any, context: functions.https.CallableContext) {
    const uid = context.auth?.uid || "", {room} = await access(validId(data?.chatId), uid);
    if (typeof data.muted !== "boolean") return error("Некорректная настройка");
    await room.ref.collection("receipts").doc(uid).set({muted: data.muted}, {merge: true});
    return {ok: true};
  }
  return {login, bootstrap, open, send, read, mute, courier, registerDevice, unregisterDevice};
}

export async function notifyChatMessage(db: admin.firestore.Firestore, chatId: string, message: admin.firestore.DocumentSnapshot,
  send: (payload: admin.messaging.Message) => Promise<string> = payload => admin.messaging().send(payload)) {
  const room = await db.doc(`courierChats/${chatId}`).get();
  if (!room.exists || Date.now() - (message.get("createdAt") || 0) > 3600000) return;
  const users = await db.collection("users").where("role", "==", "COURIER").get();
  let sent = 0, skipped = 0, failed = 0;
  for (const user of users.docs) {
    if (user.id === message.get("senderId") || chatCityKey(user.get("city")) !== chatCityKey(room.get("city")) || user.get("isBlocked") === true ||
      (user.get("selfRegistered") === true && user.get("onboardingStatus") !== "APPROVED") ||
      (room.get("kind") === "DIRECT" && !room.get("members").includes(user.id))) continue;
    const receipt = await room.ref.collection("receipts").doc(user.id).get();
    if (receipt.get("muted") === true || receipt.get("sequence") >= message.get("sequence")) continue;
    const devices = await db.collection("courierChatDevices").where("courierId", "==", user.id).get();
    const tokens = new Set<string>(devices.docs.map(doc => doc.get("token")));
    if (user.get("fcmToken")) tokens.add(user.get("fcmToken"));
    for (const token of tokens) {
      const ownership = await db.doc(`courierChatDevices/${hash(token)}`).get();
      // A device may have changed accounts. Never show another account's preview.
      if (ownership.exists ? ownership.get("courierId") !== user.id : users.docs.some(other => other.id !== user.id && other.get("fcmToken") === token)) { skipped++; continue; }
      const delivery = db.doc(`courierChatPushDeliveries/${hash(`${chatId}/${message.id}/${user.id}/${token}`)}`);
      const claimed = await db.runTransaction(async tx => {
        const current = await tx.get(delivery);
        if (["SENT", "INVALID"].includes(current.get("status"))) return false;
        if ((current.get("leaseUntil") || 0) > Date.now()) { failed++; return false; }
        tx.set(delivery, {status: "SENDING", leaseUntil: Date.now() + 60000, attempts: (current.get("attempts") || 0) + 1,
          expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + 7 * 86400000)});
        return true;
      });
      if (!claimed) { skipped++; continue; }
      const rawTitle = room.get("kind") === "CITY" ? `Курьеры · ${chatCityTitle(chatCityKey(room.get("city")), room.get("city"))}` : message.get("senderName") || "ZaKi";
      const title = Array.from(String(rawTitle)).slice(0, 120).join("");
      const body = Array.from(String(message.get("text") || "Новое сообщение")).slice(0, 300).join("");
      try {
        await send({token, notification: {title: "ZaKi · Чаты", body: "Новое сообщение в чате"}, data: {type: "COURIER_CHAT", courierId: user.id, chatId,
          messageId: message.id, title, body}, android: {priority: "high", ttl: 3600000, notification: {channelId: "zaki_chat", tag: `chat:${chatId}`}}});
        await delivery.set({status: "SENT", leaseUntil: 0, sentAt: Date.now()}, {merge: true}); sent++;
      } catch (err: any) {
        const permanent = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token", "messaging/invalid-argument"].includes(err.code);
        await delivery.set({status: permanent ? "INVALID" : "RETRY", leaseUntil: 0, errorCode: String(err.code || "unknown")}, {merge: true});
        if (!permanent) failed++;
        functions.logger.warn("Chat push delivery failed", {code: err.code, retry: !permanent});
      }
    }
  }
  functions.logger.info("Chat push completed", {sent, skipped, failed});
  if (failed) throw new Error("Transient chat push failure; retry required");
}
