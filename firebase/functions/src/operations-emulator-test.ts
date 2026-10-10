import * as assert from "assert";
import * as admin from "firebase-admin";
import {createOperationsService} from "./operations-service";
import {createShiftService, dayRange} from "./shift-service";

async function main() {
  const projectId = process.env.GCLOUD_PROJECT || "";
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && projectId === "demo-zaki-operations", "Only the isolated demo-zaki-operations emulator is allowed");
  admin.initializeApp({projectId});
  const db = admin.firestore();
  const service = createOperationsService(db, async adminId => {if (adminId !== "admin") throw new Error("Forbidden");});
  const shifts = createShiftService(db);
  await db.doc("users/courier").set({role: "COURIER", name: "Курьер", isOnShift: false, balance: 100});
  await db.doc("users/other").set({role: "COURIER", name: "Другой"});
  const draft = {adminId: "admin", phone: "930309100", name: "Клиент", color: "purple", notes: "Внутренняя заметка", tags: ["VIP"], addresses: ["Адрес"], terms: "Условия", revision: 0};
  await assert.rejects(service.saveClient({...draft, adminId: "courier"}));
  await service.saveClient(draft);
  assert.strictEqual((await db.doc("clientProfiles/992930309100").get()).get("revision"), 1);
  const competing = await Promise.allSettled([service.saveClient({...draft, revision: 1, notes: "Первый"}), service.saveClient({...draft, revision: 1, notes: "Второй"})]);
  assert.strictEqual(competing.filter(row => row.status === "fulfilled").length, 1, "A stale edit must not overwrite another dispatcher");
  await db.doc("deliveries/done").set({status: "COMPLETED", courierId: "courier", clientPhone: "930309100"});
  await db.doc("deliveries/active").set({status: "IN_PROGRESS", courierId: "courier"});
  await db.doc("taxi_orders/cancelled").set({status: "cancelled"});
  await service.saveOrder({adminId: "admin", kind: "delivery", orderId: "done", revision: 0, color: "red", notes: "Проверить"});
  await service.saveOrder({adminId: "admin", kind: "taxi", orderId: "cancelled", revision: 0, color: "blue", notes: "Отказ"});
  await assert.rejects(service.saveOrder({adminId: "admin", kind: "delivery", orderId: "active", revision: 0, color: "red", notes: ""}));
  assert.strictEqual((await service.getMetadata({adminId: "admin", kind: "orders"})).rows.length, 2);
  assert.strictEqual((await db.doc("deliveries/done").get()).get("notes"), undefined, "Notes must never leak onto public orders");
  const request = {courierId: "courier", deliveryId: "done", requestId: "same-request", message: "Клиент просит уточнить оплату"};
  await assert.rejects(service.createRequest({...request, courierId: "other"}));
  const responses = await Promise.all([service.createRequest(request), service.createRequest(request)]);
  assert.strictEqual(responses[0].id, responses[1].id);
  assert.strictEqual((await db.collection("dispatcherRequests").get()).size, 1, "Retries create one request");
  await assert.rejects(service.createRequest({...request, message: "Иной текст"}));
  assert.strictEqual((await service.listRequests({adminId: "admin", status: "OPEN"})).requests.length, 1);
  await assert.rejects(service.getCourierRequests({courierId: "other", deliveryId: "done"}));
  await Promise.all([service.resolveRequest({adminId: "admin", requestId: responses[0].id, reply: "Оплата подтверждена"}), service.resolveRequest({adminId: "admin", requestId: responses[0].id, reply: "Оплата подтверждена"})]);
  assert.strictEqual((await db.collection("courierNotifications").get()).size, 1, "Duplicate resolutions notify the courier once");
  assert.strictEqual((await service.getCourierRequests({courierId: "courier", deliveryId: "done"})).requests[0].reply, "Оплата подтверждена");
  assert.strictEqual((await db.doc("users/courier").get()).get("balance"), 100);

  await Promise.all([shifts.setShift({courierId: "courier", isOnShift: true}), shifts.setShift({courierId: "courier", isOnShift: true})]);
  const sessions = db.doc("users/courier").collection("shiftSessions");
  assert.strictEqual((await sessions.get()).size, 1, "Concurrent initialization opens one shift");
  await shifts.setShift({courierId: "courier", isOnShift: false});
  await shifts.setShift({courierId: "courier", isOnShift: false});
  assert.strictEqual((await sessions.where("endAt", "==", null).get()).size, 0);
  await shifts.setShift({courierId: "courier", isOnShift: true, expectedFlag: true});
  assert.strictEqual((await db.doc("users/courier").get()).get("isOnShift"), false, "A stale trigger cannot reopen a closed shift");
  await db.doc("users/courier").update({isOnShift: true});
  await shifts.reconcile("courier");
  assert.strictEqual((await sessions.where("endAt", "==", null).get()).size, 1);
  await shifts.setShift({courierId: "courier", isOnShift: false});
  const yesterday = new Date(Date.now() + 5 * 3600000 - 86400000).toISOString().slice(0, 10);
  const range = dayRange(yesterday), HOUR = 3600000;
  await sessions.doc("midnight").set({startAt: range.start - HOUR, endAt: range.start + HOUR});
  await sessions.doc("late").set({startAt: range.end - HOUR, endAt: range.end + HOUR});
  await db.doc("deliveries/midnight").set({courierId: "courier", createdAt: range.start - HOUR, endTime: range.start + HOUR, status: "COMPLETED", cost: 20, commission: 2});
  await db.doc("deliveries/refunded").set({courierId: "courier", endTime: range.start + HOUR, status: "CANCELLED", cost: 10, commission: 1});
  await db.doc("deliveries/tomorrow").set({courierId: "courier", endTime: range.end, status: "COMPLETED", cost: 100, commission: 10});
  const summary = await shifts.summary({courierId: "courier", day: yesterday});
  assert.strictEqual(summary.shiftMillis, HOUR * 2);
  assert.strictEqual(summary.deliveryCount, 1);
  assert.strictEqual(summary.net, 18);

  const rest = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents/`;
  for (const path of ["clientProfiles/992930309100", "orderAnnotations/delivery-done", `dispatcherRequests/${responses[0].id}`, "users/courier/shiftSessions/midnight"]) {
    assert.strictEqual((await fetch(rest + path)).status, 403, `Guests cannot read ${path}`);
    assert.strictEqual((await fetch(rest + path, {method: "PATCH", headers: {"Content-Type": "application/json"}, body: JSON.stringify({fields: {notes: {stringValue: "forged"}}})})).status, 403);
  }
  assert.strictEqual((await fetch(rest + "users/courier?updateMask.fieldPaths=activeShiftSessionId", {method: "PATCH", headers: {"Content-Type": "application/json"}, body: JSON.stringify({fields: {activeShiftSessionId: {stringValue: "forged"}}})})).status, 403);
  console.log("Operations emulator checks passed: CRM conflicts, completed/cancelled marks, order ownership, duplicate requests/replies, shift retries, midnight totals and private Firestore rules.");
  await admin.app().delete();
}
main().catch(error => {console.error(error); process.exitCode = 1;});
