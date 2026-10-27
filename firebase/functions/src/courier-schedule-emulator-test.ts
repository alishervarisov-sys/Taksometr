import * as assert from "assert";
import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {createCourierScheduleService, scheduleDays, scheduleWeek, validateScheduleOverlap} from "./courier-schedule";

async function main() {
  const projectId = process.env.GCLOUD_PROJECT || "";
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && projectId === "demo-zaki-schedule", "Only the isolated demo-zaki-schedule emulator is allowed");
  admin.initializeApp({projectId});
  const db = admin.firestore(), service = createCourierScheduleService(db);
  const context = (uid?: string) => ({auth: uid ? {uid, token: {}} : undefined}) as functions.https.CallableContext;
  const adminContext = context("admin");
  const cell = {startMinute: 540, endMinute: 1200};
  const days = [cell, cell, cell, cell, cell, null, null];
  const draft = {weekStart: "2026-10-26", revision: 0, rows: [{courierId: "a", name: "forged", phone: "secret", days}, {courierId: "b", days}]};
  assert.strictEqual(scheduleWeek("2026-10-26"), "2026-10-26");
  for (const date of ["2026-10-27", "2026-02-30", "../../bad", null]) assert.throws(() => scheduleWeek(date));
  for (const value of [[], [null], [cell, cell, cell, cell, cell, cell, {startMinute: 60, endMinute: 60}],
    Array(7).fill({startMinute: 1440, endMinute: 0}), Array(7).fill({startMinute: 0.5, endMinute: 60}), Array(7).fill({startMinute: 0, endMinute: "60"})]) {
    assert.throws(() => scheduleDays(value));
  }
  assert.throws(() => validateScheduleOverlap([{startMinute: 1320, endMinute: 600}, cell]));
  for (const [id, city] of [["a", "Душанбе"], ["b", "Худжанд"]]) {
    await db.doc(`users/${id}`).set({role: "COURIER", name: "Одно имя", surname: id, city, phone: "private-phone", passwordHash: "secret", balance: 10, isOnShift: false});
  }
  await db.doc("users/blocked").set({role: "COURIER", isBlocked: true});
  await db.doc("users/pending").set({role: "COURIER", selfRegistered: true, onboardingStatus: "PENDING"});
  await db.doc("users/public-admin").set({role: "ADMIN"});
  await db.doc("courierReviewAdmins/admin").set({enabled: true, name: "Trusted"});
  await db.doc("courierReviewAdmins/disabled").set({enabled: true});
  await db.doc("courierScheduleAdmins/disabled").set({enabled: false});
  await db.doc("courierScheduleAdmins/scoped").set({enabled: true, cityKeys: ["dushanbe"]});
  await db.doc("courierScheduleAdmins/scheduler").set({enabled: true});
  for (const uid of [undefined, "a", "public-admin", "SUPER_ADMIN", "disabled", "scoped"]) {
    await assert.rejects(service.getWeek({weekStart: draft.weekStart, adminId: "SUPER_ADMIN"}, context(uid)));
    await assert.rejects(service.saveWeek({...draft, adminId: "SUPER_ADMIN"}, context(uid)));
  }
  const initial = await service.getWeek({weekStart: draft.weekStart}, adminContext);
  assert.strictEqual(initial.revision, 0);
  assert.strictEqual(initial.copiedFromWeek, null);
  assert.deepStrictEqual(initial.couriers.map(row => row.courierId).sort(), ["a", "b"]);
  assert.ok(!JSON.stringify(initial).includes("private-phone") && !JSON.stringify(initial).includes("secret"));
  for (const rows of [[{courierId: "blocked", days}], [{courierId: "pending", days}], [{courierId: "missing", days}],
    [{courierId: "../a", days}], [{courierId: "a", days}, {courierId: "a", days}], Array(501).fill({courierId: "a", days})]) {
    await assert.rejects(service.saveWeek({...draft, rows}, adminContext));
  }
  const published = await service.saveWeek(draft, adminContext);
  assert.strictEqual(published.revision, 1);
  assert.strictEqual(published.rows.find(row => row.courierId === "a")?.name, "Одно имя a");
  assert.ok(!JSON.stringify(published).includes("forged") && !JSON.stringify(published).includes("secret"));
  assert.strictEqual((await db.doc("users/a").get()).get("isOnShift"), false, "A schedule must not open a real work session");
  assert.strictEqual((await db.collection("users/a/shiftSessions").get()).size, 0);
  const inherited = await service.getWeek({weekStart: "2026-11-02"}, adminContext);
  assert.strictEqual(inherited.copiedFromWeek, draft.weekStart);
  assert.strictEqual(inherited.revision, 0);
  assert.deepStrictEqual(inherited.rows, published.rows, "A missing week inherits all days, hours and couriers");
  assert.strictEqual((await db.doc("courierSchedules/2026-11-02").get()).exists, false, "Reading a draft must not publish assignments");
  assert.strictEqual((await service.getWeek({weekStart: "2026-10-19"}, adminContext)).copiedFromWeek, null, "Never copy a future week into the past");
  assert.strictEqual((await service.getWeek({weekStart: "2027-01-04"}, adminContext)).copiedFromWeek, draft.weekStart, "Skipped weeks and year boundaries use the last published earlier week");
  await db.doc("users/b").update({isBlocked: true});
  await db.doc("users/a").update({name: "Новое имя"});
  const filtered = await service.getWeek({weekStart: "2026-11-02"}, adminContext);
  assert.deepStrictEqual(filtered.rows.map(row => row.courierId), ["a"], "Blocked couriers must not be inherited");
  assert.strictEqual(filtered.rows[0].name, "Новое имя a", "Copied names come from the current directory");
  await db.doc("users/b").update({isBlocked: false});
  await db.doc("users/a").update({name: "Одно имя"});
  const competing = await Promise.allSettled([
    service.saveWeek({...draft, revision: 1}, adminContext), service.saveWeek({...draft, revision: 1}, context("scheduler")),
  ]);
  assert.strictEqual(competing.filter(result => result.status === "fulfilled").length, 1, "Only one edit can win a revision");
  assert.strictEqual((await db.collection(`courierSchedules/${draft.weekStart}/audit`).get()).size, 2);
  const nightDays = [null, null, null, null, null, null, {startMinute: 1320, endMinute: 600}];
  await service.saveWeek({weekStart: "2026-10-19", revision: 0, rows: [{courierId: "a", days: nightDays}]}, adminContext)
    .then(() => assert.fail("Sunday night must not overlap the existing Monday shift"), () => {});
  await service.saveWeek({weekStart: "2026-11-02", revision: 0, rows: [{courierId: "a", days: [cell, null, null, null, null, null, null]}]}, adminContext);
  const existing = await service.getWeek({weekStart: "2026-11-02"}, adminContext);
  assert.strictEqual(existing.copiedFromWeek, null, "Existing weeks always keep their own edits");
  assert.strictEqual(existing.rows.length, 1);
  assert.strictEqual(existing.rows[0].days[1], null);
  await assert.rejects(service.saveWeek({...draft, revision: 2, rows: [{courierId: "a", days: nightDays}]}, adminContext));

  const token = (uid: string) => [Buffer.from(JSON.stringify({alg: "none", typ: "JWT"})).toString("base64url"),
    Buffer.from(JSON.stringify({aud: projectId, iss: `https://securetoken.google.com/${projectId}`, sub: uid, user_id: uid,
      iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, firebase: {sign_in_provider: "custom"}})).toString("base64url"), ""].join(".");
  const rest = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents/`;
  const get = (path: string, uid?: string) => fetch(rest + path, {headers: uid ? {Authorization: `Bearer ${token(uid)}`} : {}});
  const path = `courierSchedules/${draft.weekStart}`;
  for (const uid of ["a", "b", "admin", "scheduler"]) assert.strictEqual((await get(path, uid)).status, 200, `Shared timetable is visible to ${uid}`);
  for (const uid of [undefined, "blocked", "pending", "public-admin", "disabled", "scoped", "unknown"]) assert.strictEqual((await get(path, uid)).status, 403, `No timetable access for ${uid}`);
  assert.strictEqual((await get("courierSchedules/2027-01-04", "a")).status, 404, "An unpublished week can be observed");
  for (const uid of ["a", "admin"]) {
    assert.strictEqual((await get("courierSchedules", uid)).status, 403, "Collection listing is private");
    assert.strictEqual((await get("courierScheduleAdmins/scheduler", uid)).status, 403);
    const audit = (await db.collection(path + "/audit").get()).docs[0].id;
    assert.strictEqual((await get(path + "/audit/" + audit, uid)).status, 403);
    assert.strictEqual((await fetch(rest + path, {method: "PATCH", headers: {Authorization: `Bearer ${token(uid)}`, "Content-Type": "application/json"}, body: JSON.stringify({fields: {revision: {integerValue: "99"}}})})).status, 403);
    assert.strictEqual((await fetch(rest + "courierScheduleAdmins/attacker", {method: "PATCH", headers: {Authorization: `Bearer ${token(uid)}`, "Content-Type": "application/json"}, body: JSON.stringify({fields: {enabled: {booleanValue: true}}})})).status, 403);
  }
  await service.saveWeek({...draft, revision: 2, rows: []}, adminContext);
  assert.deepStrictEqual((await service.getWeek({weekStart: draft.weekStart}, adminContext)).rows, [], "Cancellation clears published shifts");
  assert.strictEqual((await service.getWeek({weekStart: draft.weekStart}, adminContext)).copiedFromWeek, null, "An explicitly empty week is never refilled");
  await service.saveWeek({weekStart: "2026-11-09", revision: 0, rows: []}, adminContext);
  const afterEmpty = await service.getWeek({weekStart: "2026-11-16"}, adminContext);
  assert.strictEqual(afterEmpty.copiedFromWeek, "2026-11-09");
  assert.deepStrictEqual(afterEmpty.rows, [], "An empty previous publication stops old assignments from reappearing");
  console.log("Schedule emulator checks passed: automatic draft carry-over, eligibility, skipped weeks, preserved edits/cancellations, authenticated grants, revision conflicts, night boundaries and private rules.");
  await admin.app().delete();
}
main().catch(error => {console.error(error); process.exitCode = 1;});
