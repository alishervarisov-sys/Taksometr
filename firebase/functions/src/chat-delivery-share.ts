import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {createHash} from "crypto";
import {ChatShare, ChatSharedPoint, parseChatContent} from "./chat-content";
import {ChatAdmin, chatAdminInCity} from "./chat-admin-access";
import {chatCityKey} from "./chat-city";

const invalid = (message: string): never => {throw new functions.https.HttpsError("failed-precondition", message);};
const text = (value: unknown, max = 300) => typeof value === "string" ? value.trim().slice(0, max) : "";
export function sharedPoint(value: any): ChatSharedPoint | undefined {
  if (!value || !Number.isFinite(value.latitude) || !Number.isFinite(value.longitude) ||
    Math.abs(value.latitude) > 90 || Math.abs(value.longitude) > 180 || (value.latitude === 0 && value.longitude === 0)) return undefined;
  return {latitude: value.latitude, longitude: value.longitude, address: text(value.address),
    ...(Number.isSafeInteger(value.timestamp) && value.timestamp > 0 && value.timestamp <= Date.now() + 60000 ? {timestamp: value.timestamp} : {})};
}
export function createDeliverySharing(db: admin.firestore.Firestore) {
  async function courier(uid: unknown) {
    return typeof uid === "string" && /^[A-Za-z0-9_-]{1,150}$/.test(uid) ? db.doc(`users/${uid}`).get() : null;
  }
  async function deliveryCity(row: admin.firestore.DocumentSnapshot) {
    const explicit = text(row.get("cityKey") || row.get("city"));
    if (explicit) return chatCityKey(explicit);
    const assigned = await courier(row.get("courierId"));
    if (assigned?.get("city")) return chatCityKey(assigned.get("city"));
    // Old unassigned orders may have no city. A global admin explicitly chooses
    // a destination chat; a scoped admin cannot infer authority from that absence.
    return "";
  }
  async function allowed(actor: ChatAdmin, room: admin.firestore.DocumentSnapshot, row: admin.firestore.DocumentSnapshot) {
    const city = await deliveryCity(row);
    return row.exists && chatAdminInCity(actor, room.get("city")) &&
      (city ? city === chatCityKey(room.get("city")) && chatAdminInCity(actor, city) : actor.cityKeys.length === 0);
  }
  async function content(data: any, actor: ChatAdmin, room: admin.firestore.DocumentSnapshot) {
    if (typeof data?.deliveryId !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(data.deliveryId) || !["ORDER", "LOCATION"].includes(data?.type)) return invalid("Выберите заказ");
    const row = await db.doc(`deliveries/${data.deliveryId}`).get();
    if (!await allowed(actor, room, row)) return invalid("Заказ недоступен для этого города");
    const pickup = sharedPoint(row.get("pickup")), destination = sharedPoint(row.get("destination"));
    const share: ChatShare = {deliveryId: row.id, status: text(row.get("status"), 40), courierName: text(row.get("courierName"), 80),
      amount: Number.isFinite(row.get("fixedPrice")) ? row.get("fixedPrice") : Number.isFinite(row.get("cost")) ? row.get("cost") : null,
      snapshotAt: Date.now(), ...(pickup ? {pickup} : {}), ...(destination ? {destination} : {})};
    let summary = `Заказ №${row.id}\n${pickup?.address || "Адрес забора не указан"} → ${destination?.address || "Адрес доставки не указан"}\nСтатус: ${share.status}`;
    if (data.type === "LOCATION") {
      if (!["PICKUP", "DESTINATION", "COURIER"].includes(data?.source)) return invalid("Выберите точку на карте");
      const assigned = data.source === "COURIER" ? await courier(row.get("courierId")) : null;
      const point = data.source === "PICKUP" ? pickup : data.source === "DESTINATION" ? destination : sharedPoint(assigned?.get("lastLocation"));
      if (!point || (data.source === "COURIER" && !point.timestamp)) return invalid("Местоположение пока недоступно");
      share.point = point; share.source = data.source;
      const label = data.source === "PICKUP" ? "Точка забора" : data.source === "DESTINATION" ? "Точка доставки" : "Местоположение курьера";
      summary = `${label} · заказ №${row.id}\n${point.address || `${point.latitude}, ${point.longitude}`}\nhttps://www.google.com/maps/search/?api=1&query=${point.latitude},${point.longitude}`;
      if (point.timestamp) summary += `\nКоординаты на ${new Date(point.timestamp).toISOString()}`;
    }
    // Whitelist snapshots only: never forward client phones, confirmation codes,
    // private notes, full GPS trails or an editable/privileged admin URL.
    const fingerprint = createHash("sha256").update(JSON.stringify({type: data.type, deliveryId: row.id, source: data.source || ""})).digest("hex");
    return {...parseChatContent({text: summary}), type: data.type as string, share, fingerprint};
  }
  async function options(actor: ChatAdmin, room: admin.firestore.DocumentSnapshot) {
    const rows = await db.collection("deliveries").orderBy("createdAt", "desc").limit(100).get();
    const results = await Promise.all(rows.docs.map(async row => !await allowed(actor, room, row) ? null : {
      id: row.id, status: text(row.get("status"), 40), pickup: text(row.get("pickup")?.address), destination: text(row.get("destination")?.address),
    }));
    return results.filter(Boolean);
  }
  return {content, options};
}
