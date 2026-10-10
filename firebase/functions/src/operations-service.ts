import * as admin from "firebase-admin";
import * as functions from "firebase-functions";

export const MARK_COLORS = ["", "red", "orange", "yellow", "green", "blue", "purple"];
const fail = (message: string): never => { throw new functions.https.HttpsError("invalid-argument", message); };
export function clientPhoneKey(value: unknown): string {
  if (typeof value !== "string") return fail("Укажите телефон клиента");
  let digits = value.replace(/[^0-9]/g, "");
  if (digits.length === 9) digits = "992" + digits;
  if (!/^\d{10,15}$/.test(digits)) return fail("Некорректный телефон клиента");
  return digits;
}
function text(value: unknown, max: number, required = false): string {
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) return fail("Некорректный текст или превышена допустимая длина");
  return value.trim();
}
function color(value: unknown): string {
  if (typeof value !== "string" || !MARK_COLORS.includes(value)) return fail("Выберите цвет отметки");
  return value;
}
function list(value: unknown, count: number, length: number): string[] {
  if (!Array.isArray(value) || value.length > count) return fail("Слишком много значений");
  return [...new Set(value.map(item => text(item, length, true)))];
}
function id(value: unknown, max = 128): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value) || value.length > max) return fail("Некорректный идентификатор");
  return value;
}
export function parseClientProfile(data: any) {
  return {phone: clientPhoneKey(data.phone), name: text(data.name, 120), color: color(data.color),
    notes: text(data.notes, 5000), tags: list(data.tags, 12, 40), addresses: list(data.addresses, 20, 300),
    terms: text(data.terms, 2000)};
}

export function createOperationsService(db: admin.firestore.Firestore, verifyAdmin: (id: string) => Promise<void>) {
  async function courier(courierId: string) {
    const snapshot = await db.collection("users").doc(courierId).get();
    if (!snapshot.exists || snapshot.get("role") !== "COURIER" || snapshot.get("isBlocked") === true) {
      throw new functions.https.HttpsError("permission-denied", "Курьер недоступен");
    }
    return snapshot;
  }
  // Internal notes are never placed on publicly readable users/deliveries.
  async function getMetadata(data: any) {
    await verifyAdmin(data?.adminId);
    const collection = data?.kind === "clients" ? "clientProfiles" : data?.kind === "orders" ? "orderAnnotations" : fail("Некорректный раздел");
    let query = db.collection(collection).orderBy(admin.firestore.FieldPath.documentId()).limit(200);
    if (data.after) query = query.startAfter(id(data.after, 300));
    const rows = await query.get();
    return {rows: rows.docs.map(doc => ({id: doc.id, ...doc.data()})), next: rows.size === 200 ? rows.docs[rows.size - 1].id : null};
  }
  async function saveRecord(ref: admin.firestore.DocumentReference, payload: any, data: any) {
    if (!Number.isInteger(data.revision) || data.revision < 0) fail("Обновите карточку перед сохранением");
    return db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if ((current.get("revision") || 0) !== data.revision) {
        throw new functions.https.HttpsError("aborted", "Карточку изменил другой диспетчер. Обновите данные и повторите.");
      }
      const record = {...payload, revision: data.revision + 1, updatedBy: data.adminId, updatedAt: Date.now()};
      tx.set(ref, record);
      return {id: ref.id, ...record};
    });
  }
  async function saveClient(data: any) {
    await verifyAdmin(data?.adminId);
    const profile = parseClientProfile(data);
    return saveRecord(db.collection("clientProfiles").doc(profile.phone), profile, data);
  }
  async function saveOrder(data: any) {
    await verifyAdmin(data?.adminId);
    const orderId = id(data?.orderId);
    const kind = data?.kind;
    if (kind !== "delivery" && kind !== "taxi") fail("Некорректный тип заказа");
    const ref = db.collection("orderAnnotations").doc(`${kind}-${orderId}`);
    const orderRef = db.collection(kind === "delivery" ? "deliveries" : "taxi_orders").doc(orderId);
    const payload = {kind, orderId, color: color(data.color), notes: text(data.notes, 5000)};
    if (!Number.isInteger(data.revision) || data.revision < 0) fail("Обновите карточку");
    return db.runTransaction(async tx => {
      const [order, current] = await Promise.all([tx.get(orderRef), tx.get(ref)]);
      if (!order.exists || !["COMPLETED", "CANCELLED", "completed", "cancelled"].includes(order.get("status"))) {
        throw new functions.https.HttpsError("failed-precondition", "Отметки доступны для завершённых и отменённых заказов");
      }
      if ((current.get("revision") || 0) !== data.revision) throw new functions.https.HttpsError("aborted", "Отметку изменил другой диспетчер. Обновите данные.");
      const record = {...payload, revision: data.revision + 1, updatedAt: Date.now(), updatedBy: data.adminId};
      tx.set(ref, record);
      return {id: ref.id, ...record};
    });
  }
  async function createRequest(data: any) {
    const courierId = id(data?.courierId);
    const deliveryId = id(data?.deliveryId);
    const requestId = id(data?.requestId);
    const message = text(data?.message, 2000, true);
    const ref = db.collection("dispatcherRequests").doc(`${courierId}-${requestId}`);
    return db.runTransaction(async tx => {
      const [user, order, existing] = await Promise.all([
        tx.get(db.collection("users").doc(courierId)), tx.get(db.collection("deliveries").doc(deliveryId)), tx.get(ref),
      ]);
      if (!user.exists || user.get("role") !== "COURIER" || user.get("isBlocked") === true || !order.exists || order.get("courierId") !== courierId) {
        throw new functions.https.HttpsError("permission-denied", "Заказ недоступен этому курьеру");
      }
      if (existing.exists) {
        if (existing.get("deliveryId") !== deliveryId || existing.get("message") !== message) fail("Идентификатор обращения уже использован");
        return {id: ref.id, status: existing.get("status")};
      }
      tx.set(ref, {courierId, courierName: user.get("name") || "Курьер", courierPhone: user.get("phone") || "",
        deliveryId, clientPhone: order.get("clientPhone") || "", pickupAddress: order.get("pickup.address") || "",
        destinationAddress: order.get("destination.address") || "", message, status: "OPEN", reply: "", createdAt: Date.now()});
      return {id: ref.id, status: "OPEN"};
    });
  }
  async function listRequests(data: any) {
    await verifyAdmin(data?.adminId);
    let query = db.collection("dispatcherRequests").orderBy("createdAt", "desc").limit(100);
    if (data.status === "OPEN" || data.status === "RESOLVED") query = query.where("status", "==", data.status);
    const snapshot = await query.get();
    return {requests: snapshot.docs.map(doc => ({id: doc.id, ...doc.data()}))};
  }
  async function getCourierRequests(data: any) {
    const courierId = id(data?.courierId), deliveryId = id(data?.deliveryId);
    await courier(courierId);
    const order = await db.collection("deliveries").doc(deliveryId).get();
    if (!order.exists || order.get("courierId") !== courierId) throw new functions.https.HttpsError("permission-denied", "Заказ недоступен");
    const rows = await db.collection("dispatcherRequests").where("courierId", "==", courierId).where("deliveryId", "==", deliveryId).orderBy("createdAt", "desc").limit(20).get();
    return {requests: rows.docs.map(doc => ({id: doc.id, message: doc.get("message"), status: doc.get("status"), reply: doc.get("reply"), createdAt: doc.get("createdAt")}))};
  }
  async function resolveRequest(data: any) {
    await verifyAdmin(data?.adminId);
    const ref = db.collection("dispatcherRequests").doc(id(data?.requestId, 300));
    const reply = text(data?.reply, 2000, true);
    return db.runTransaction(async tx => {
      const request = await tx.get(ref);
      if (!request.exists) throw new functions.https.HttpsError("not-found", "Обращение не найдено");
      if (request.get("status") === "RESOLVED") return {success: true, alreadyResolved: true};
      tx.update(ref, {status: "RESOLVED", reply, resolvedBy: data.adminId, resolvedAt: Date.now()});
      const notification = db.collection("courierNotifications").doc(`dispatcher_${ref.id}`);
      tx.set(notification, {courierId: request.get("courierId"), deliveryId: request.get("deliveryId"),
        title: "Ответ диспетчера", body: reply, payload: {deliveryId: request.get("deliveryId")}, type: "DISPATCHER_REPLY", status: "PENDING", attempts: 0, createdAt: Date.now()});
      return {success: true};
    });
  }
  return {getMetadata, saveClient, saveOrder, createRequest, listRequests, getCourierRequests, resolveRequest};
}
