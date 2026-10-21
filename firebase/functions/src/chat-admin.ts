import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {createHash} from "crypto";
import {chatCityKey, chatCityTitle} from "./chat-city";
import {createDeliverySharing} from "./chat-delivery-share";
import {parseChatContent} from "./chat-content";
import {ChatAdmin, chatAdminInCity, findChatAdmin, requireChatAdmin} from "./chat-admin-access";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const invalid = (text: string): never => { throw new functions.https.HttpsError("invalid-argument", text); };
const denied = (): never => { throw new functions.https.HttpsError("permission-denied", "Нет доступа к этому чату"); };
const id = (value: unknown): string => typeof value === "string" && /^[A-Za-z0-9_-]{1,150}$/.test(value) ? value : invalid("Некорректный идентификатор");
type Context = functions.https.CallableContext;
export function createChatAdminService(db: admin.firestore.Firestore) {
  const sharing = createDeliverySharing(db);
  async function access(data: any, context: Context) {
    const actor = await requireChatAdmin(db, context.auth?.uid);
    const room = await db.doc(`courierChats/${id(data?.chatId)}`).get();
    if (!room.exists || !chatAdminInCity(actor, room.get("city")) ||
      (room.get("kind") !== "CITY" && !(room.get("members") || []).includes(actor.id))) denied();
    return {actor, room};
  }
  async function bootstrap(_data: any, context: Context) {
    const actor = await requireChatAdmin(db, context.auth?.uid);
    const [users, rooms, config] = await Promise.all([db.collection("users").where("role", "==", "COURIER").get(),
      db.collection("courierChats").where("kind", "==", "CITY").get(), db.doc("settings/webPush").get()]);
    const cities = new Map<string, string>();
    users.docs.forEach(doc => { const city = doc.get("city"); if (typeof city === "string" && city.trim() && chatAdminInCity(actor, city)) cities.set(chatCityKey(city), city); });
    rooms.docs.forEach(doc => { if (chatAdminInCity(actor, doc.get("city"))) cities.set(chatCityKey(doc.get("city")), doc.get("city")); });
    const cityIds = await Promise.all([...cities].map(async ([cityKey, city]) => {
      const histories = rooms.docs.filter(doc => chatCityKey(doc.get("city")) === cityKey).sort((a, b) => a.id.localeCompare(b.id));
      const route = db.doc(`courierChatCities/${hash(cityKey)}`);
      let roomId = histories[0]?.id || `city-${hash(cityKey)}`;
      await db.runTransaction(async tx => {
        const routing = await tx.get(route);
        if (routing.exists) roomId = routing.get("chatId");
        const ref = db.doc(`courierChats/${roomId}`), room = await tx.get(ref);
        if (!routing.exists) tx.set(route, {chatId: roomId, cityKey, historyChatIds: histories.filter(doc => doc.id !== roomId).map(doc => doc.id)});
        if (routing.exists && !Array.isArray(routing.get("historyChatIds"))) tx.update(route, {historyChatIds: histories.filter(doc => doc.id !== roomId).map(doc => doc.id)});
        if (!room.exists) tx.set(ref, {kind: "CITY", city, cityKey, title: `Курьеры · ${chatCityTitle(cityKey, city)}`, members: [], sequence: 0, updatedAt: 0, lastText: ""});
        else if (room.get("cityKey") !== cityKey) tx.update(ref, {cityKey});
      });
      return roomId;
    }));
    return {actor, cityIds, cityKeys: [...cities.keys()], vapidKey: process.env.FIREBASE_WEB_PUSH_VAPID_KEY || config.get("vapidKey") || "",
      couriers: users.docs.filter(doc => doc.get("isBlocked") !== true && chatAdminInCity(actor, doc.get("city")) &&
        (doc.get("selfRegistered") !== true || doc.get("onboardingStatus") === "APPROVED"))
        .map(doc => ({id: doc.id, name: doc.get("name") || "Курьер", city: doc.get("city") || "", cityKey: chatCityKey(doc.get("city"))}))};
  }
  async function send(data: any, context: Context) {
    const {actor, room} = await access(data, context);
    const content = ["ORDER", "LOCATION"].includes(data?.type) ? await sharing.content(data, actor, room) : parseChatContent(data, true);
    const ref = room.ref.collection("messages").doc(`${actor.id}_${id(data?.messageId)}`);
    if (room.get("kind") === "CITY") {
      const route = await db.doc(`courierChatCities/${hash(chatCityKey(room.get("city")))}`).get();
      if (route.get("chatId") !== room.id) invalid("Откройте основной чат города");
    }
    await db.runTransaction(async tx => {
      const [current, existing] = await Promise.all([tx.get(room.ref), tx.get(ref)]);
      if (existing.exists) { if (existing.get("fingerprint") !== content.fingerprint) invalid("Идентификатор сообщения уже использован"); return; }
      const sequence = Number(current.get("sequence") || 0) + 1, createdAt = Date.now();
      tx.set(ref, {senderId: actor.id, senderName: actor.name, senderAdmin: true, type: content.type, text: content.text,
        stickerId: content.stickerId, durationMs: content.durationMs, attachmentMime: content.attachment?.mime || "", attachmentId: content.attachment ? ref.id : "",
        ...(content.poll ? {poll: content.poll} : {}), ...(content.share ? {share: content.share} : {}), sequence, createdAt, fingerprint: content.fingerprint});
      if (content.attachment) tx.set(room.ref.collection("attachments").doc(ref.id), content.attachment);
      tx.update(room.ref, {sequence, lastText: content.text, lastSenderId: actor.id, updatedAt: createdAt});
    });
    return {messageId: ref.id};
  }
  async function open(data: any, context: Context) {
    const actor = await requireChatAdmin(db, context.auth?.uid), peer = await db.doc(`users/${id(data?.courierId)}`).get();
    if (peer.get("role") !== "COURIER" || peer.get("isBlocked") === true || !chatAdminInCity(actor, peer.get("city")) ||
      (peer.get("selfRegistered") === true && peer.get("onboardingStatus") !== "APPROVED")) denied();
    const cityKey = chatCityKey(peer.get("city")), members = [actor.id, peer.id].sort();
    const existing = await db.collection("courierChats").where("members", "array-contains", actor.id).get();
    const legacy = existing.docs.find(doc => doc.get("kind") === "DIRECT" && doc.get("cityKey") === cityKey && doc.get("members")?.length === 2 && doc.get("members").includes(peer.id));
    const ref = legacy?.ref || db.doc(`courierChats/dm-${hash(JSON.stringify([cityKey, ...members]))}`);
    await db.runTransaction(async tx => {
      if (!(await tx.get(ref)).exists) tx.set(ref, {kind: "DIRECT", city: peer.get("city"), cityKey, members,
        names: {[actor.id]: actor.name, [peer.id]: peer.get("name") || "Курьер"}, sequence: 0, updatedAt: 0, lastText: ""});
    });
    return {chatId: ref.id};
  }
  async function read(data: any, context: Context) {
    const {actor, room} = await access(data, context), sequence = data?.sequence;
    if (!Number.isSafeInteger(sequence) || sequence < 0) invalid("Некорректная отметка прочтения");
    const ref = room.ref.collection("receipts").doc(actor.id);
    await db.runTransaction(async tx => {
      const [current, previous] = await Promise.all([tx.get(room.ref), tx.get(ref)]);
      tx.set(ref, {sequence: Math.max(Number(previous.get("sequence") || 0), Math.min(sequence, Number(current.get("sequence") || 0)))}, {merge: true});
    });
    return {ok: true};
  }
  async function moderate(data: any, context: Context) {
    const {actor, room} = await access(data, context);
    if (room.get("kind") !== "CITY") invalid("Управление доступно в группе города");
    const action = data?.action;
    await db.runTransaction(async tx => {
      const current = await tx.get(room.ref);
      if (action === "BLOCK" || action === "UNBLOCK") {
        const uid = id(data?.courierId), user = await tx.get(db.doc(`users/${uid}`));
        if (user.get("role") !== "COURIER" || chatCityKey(user.get("city")) !== chatCityKey(room.get("city"))) invalid("Выберите курьера этого города");
        const blocked = new Set<string>(current.get("blockedIds") || []);
        if (action === "BLOCK") blocked.add(uid); else blocked.delete(uid);
        if (blocked.size > 1000) invalid("Слишком много ограничений в группе");
        tx.update(room.ref, {blockedIds: [...blocked]});
      } else if (action === "PIN" || action === "UNPIN") {
        const message = action === "PIN" ? await tx.get(room.ref.collection("messages").doc(id(data?.messageId))) : null;
        if (action === "PIN" && (!message?.exists || message.get("deleted") === true)) invalid("Сообщение недоступно");
        tx.update(room.ref, {pinned: message ? {id: message.id, text: message.get("text"), senderName: message.get("senderName"), by: actor.id} : null});
      } else if (action === "DELETE" || action === "CLOSE_POLL") {
        const ref = room.ref.collection("messages").doc(id(data?.messageId)), message = await tx.get(ref);
        if (!message.exists) invalid("Сообщение недоступно");
        if (action === "CLOSE_POLL") {
          if (message.get("type") !== "POLL") invalid("Это не опрос");
          tx.update(ref, {"poll.closed": true});
        } else {
          tx.update(ref, {text: "Сообщение удалено администратором", type: "TEXT", attachmentId: "", stickerId: "", poll: admin.firestore.FieldValue.delete(), share: admin.firestore.FieldValue.delete(), deleted: true});
          tx.delete(room.ref.collection("attachments").doc(message.id));
          if (current.get("pinned")?.id === message.id) tx.update(room.ref, {pinned: null});
          if (current.get("sequence") === message.get("sequence")) tx.update(room.ref, {lastText: "Сообщение удалено администратором"});
        }
      } else invalid("Неизвестное действие");
      tx.set(room.ref.collection("moderation").doc(), {action, actorId: actor.id, courierId: data?.courierId || "", messageId: data?.messageId || "", at: Date.now()});
    });
    return {ok: true};
  }
  async function vote(data: any, context: Context) {
    const uid = context.auth?.uid;
    if (!uid) denied();
    const roomRef = db.doc(`courierChats/${id(data?.chatId)}`), ref = roomRef.collection("messages").doc(id(data?.messageId));
    const actor = await findChatAdmin(db, uid!);
    const user = actor ? null : await db.doc(`users/${uid}`).get();
    await db.runTransaction(async tx => {
      const [room, message, previous] = await Promise.all([tx.get(roomRef), tx.get(ref), tx.get(ref.collection("votes").doc(uid!))]);
      const cityAllowed = actor ? chatAdminInCity(actor, room.get("city")) : user?.get("role") === "COURIER" && user?.get("isBlocked") !== true &&
        (user?.get("selfRegistered") !== true || user?.get("onboardingStatus") === "APPROVED") && chatCityKey(user?.get("city")) === chatCityKey(room.get("city"));
      if (!room.exists || !cityAllowed || (room.get("kind") !== "CITY" && !(room.get("members") || []).includes(uid)) || (room.get("blockedIds") || []).includes(uid)) denied();
      const poll = message.get("poll"), option = data?.option;
      if (!message.exists || message.get("type") !== "POLL" || !poll || poll.closed || !Number.isInteger(option) || option < 0 || option >= poll.options.length) invalid("Опрос недоступен");
      const counts = [...poll.counts], old = previous.get("option");
      if (old === option) return;
      if (Number.isInteger(old)) counts[old] = Math.max(0, counts[old] - 1);
      counts[option]++;
      tx.update(ref, {"poll.counts": counts});
      tx.set(previous.ref, {option});
    });
    return {ok: true};
  }
  async function registerDevice(data: any, context: Context) {
    const actor = await requireChatAdmin(db, context.auth?.uid), token = data?.token;
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) invalid("Некорректное устройство");
    const ref = db.doc(`courierChatAdminDevices/${hash(token)}`);
    await db.runTransaction(async tx => {
      const previous = await tx.get(ref);
      if (data.enabled === false) { if (previous.get("uid") === actor.id) tx.delete(ref); }
      else tx.set(ref, {uid: actor.id, token, updatedAt: Date.now()});
    });
    return {ok: true};
  }
  async function deliveryOptions(data: any, context: Context) {
    const {actor, room} = await access(data, context);
    return {deliveries: await sharing.options(actor, room)};
  }
  async function deliveryPreview(data: any, context: Context) {
    const {actor, room} = await access(data, context);
    const content = await sharing.content(data, actor, room);
    return {text: content.text, share: content.share};
  }
  return {bootstrap, send, open, read, moderate, vote, registerDevice, deliveryOptions, deliveryPreview};
}

export async function notifyChatAdmins(db: admin.firestore.Firestore, chatId: string, message: admin.firestore.DocumentSnapshot,
  send: (payload: admin.messaging.Message) => Promise<string> = payload => admin.messaging().send(payload)) {
  if (Date.now() - Number(message.get("createdAt") || 0) > 3600000) return;
  const [room, devices] = await Promise.all([db.doc(`courierChats/${chatId}`).get(), db.collection("courierChatAdminDevices").get()]);
  if (!room.exists) return;
  let retry = false;
  for (const device of devices.docs) {
    const uid = device.get("uid"), actor: ChatAdmin | null = await findChatAdmin(db, uid);
    if (!actor || actor.id === message.get("senderId") || !chatAdminInCity(actor, room.get("city")) ||
      (room.get("kind") !== "CITY" && !(room.get("members") || []).includes(uid))) continue;
    const delivery = db.doc(`courierChatPushDeliveries/${hash(`admin/${chatId}/${message.id}/${device.id}`)}`);
    const claimed = await db.runTransaction(async tx => {
      const row = await tx.get(delivery);
      if (["SENT", "INVALID"].includes(row.get("status"))) return false;
      if (row.get("leaseUntil") > Date.now()) { retry = true; return false; }
      tx.set(delivery, {status: "SENDING", leaseUntil: Date.now() + 60000, expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + 7 * 86400000)});
      return true;
    });
    if (!claimed) continue;
    try {
      await send({token: device.get("token"), data: {type: "ADMIN_CHAT", uid, chatId, messageId: message.id,
        title: "ZaKi · Чаты", body: "Новое сообщение в чате"}, webpush: {headers: {Urgency: "high", TTL: "3600"}}});
      await delivery.set({status: "SENT", leaseUntil: 0}, {merge: true});
    } catch (failure: any) {
      const permanent = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token", "messaging/invalid-argument"].includes(failure.code);
      await delivery.set({status: permanent ? "INVALID" : "RETRY", leaseUntil: 0}, {merge: true});
      if (!permanent) retry = true;
    }
  }
  if (retry) throw new Error("Retry admin chat notifications");
}
