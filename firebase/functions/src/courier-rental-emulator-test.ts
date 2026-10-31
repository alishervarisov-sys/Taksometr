import * as assert from "assert";
import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {createCourierRentalService, nextRentalDebit, rentalDate, rentalTime} from "./courier-rental";
import {createCourierLanguageService} from "./courier-localization";

async function main() {
  const projectId = process.env.GCLOUD_PROJECT;
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && projectId === "demo-zaki-rental", "Only isolated demo-zaki-rental is allowed");
  admin.initializeApp({projectId});
  const db = admin.firestore();
  let now = Date.parse("2026-10-31T14:59:00Z"); // 19:59 Dushanbe
  const service = createCourierRentalService(db, () => now);
  const context = (uid?: string) => ({auth: uid ? {uid, token: {}} : undefined}) as functions.https.CallableContext;
  const trusted = context("admin");
  const draft = {courierId: "a", enabled: true, dailyAmount: 30.25, debitTime: "20:00", revision: 0};
  for (const bad of [null, "9:00", "24:00", "00:60", "20:00:01"]) assert.throws(() => rentalTime(bad));
  assert.strictEqual(rentalDate(Date.parse("2026-12-31T19:00:00Z")), "2027-01-01");
  assert.strictEqual(nextRentalDebit(now, "20:00"), Date.parse("2026-10-31T15:00:00Z"));
  assert.strictEqual(nextRentalDebit(Date.parse("2026-10-31T15:00:00Z"), "20:00"), Date.parse("2026-11-01T15:00:00Z"));
  assert.strictEqual(nextRentalDebit(now, "20:00", "2026-10-31"), Date.parse("2026-11-01T15:00:00Z"));
  assert.strictEqual(nextRentalDebit(Date.parse("2026-12-31T18:59:59Z"), "00:00"), Date.parse("2026-12-31T19:00:00Z"));
  await db.doc("users/a").set({role: "COURIER", name: "А", balance: 5, isOnShift: false});
  await db.doc("users/b").set({role: "COURIER", name: "Б", balance: 100});
  await db.doc("users/fake-admin").set({role: "ADMIN"});
  await db.doc("courierReviewAdmins/admin").set({enabled: true});
  await db.doc("courierReviewAdmins/disabled").set({enabled: true});
  await db.doc("courierRentalAdmins/disabled").set({enabled: false});
  await db.doc("courierRentalAdmins/scoped").set({enabled: true, cityKeys: ["dushanbe"]});
  await db.doc("courierRentalAdmins/rent-admin").set({enabled: true});
  for (const uid of [undefined, "a", "fake-admin", "SUPER_ADMIN", "disabled", "scoped"]) {
    await assert.rejects(service.get({courierId: "a", adminId: "SUPER_ADMIN"}, context(uid)));
    await assert.rejects(service.save({...draft, adminId: "SUPER_ADMIN"}, context(uid)));
  }
  assert.strictEqual((await service.get({courierId: "a"}, context("rent-admin"))).enabled, false);
  for (const amount of [0, -5, NaN, Infinity, 100001, "30", 30.001]) {
    await assert.rejects(service.save({...draft, dailyAmount: amount}, trusted));
  }
  await assert.rejects(service.save({...draft, courierId: "missing"}, trusted));
  const saved = await service.save(draft, trusted);
  assert.strictEqual(saved.revision, 1);
  assert.strictEqual(saved.nextDebitAt, Date.parse("2026-10-31T15:00:00Z"));
  assert.strictEqual((await db.doc("users/a").get()).get("rentalDailyAmount"), 30.25);
  assert.strictEqual(await service.chargeOne("a"), false, "Never charge before the selected time");
  await assert.rejects(service.save({...draft, dailyAmount: 40}, trusted), "Stale revisions must fail");
  now += 60000;
  await Promise.all([service.chargeOne("a"), service.chargeOne("a"), service.chargeDue()]);
  assert.strictEqual((await db.doc("users/a").get()).get("balance"), -25.25, "Full debit is allowed off shift and into negative balance");
  assert.strictEqual((await db.collection("transactions").get()).size, 1, "Concurrent schedulers charge once");
  const entry = (await db.doc("transactions/rental_a_2026-10-31").get()).data()!;
  assert.strictEqual(entry.amount, -30.25);
  assert.strictEqual(entry.balanceAfter, -25.25);
  assert.strictEqual(entry.type, "SCOOTER_RENTAL");
  const notification = (await db.doc("courierNotifications/rental_a_2026-10-31").get()).data()!;
  assert.strictEqual(notification.status, "PENDING");
  assert.strictEqual(notification.payload.courierId, "a");
  assert.ok(notification.body.includes("30.25") && notification.body.includes("-25.25"));
  await service.chargeDue();
  assert.strictEqual((await db.collection("courierNotifications").get()).size, 1, "Retries do not duplicate inbox entries");
  // Changing the time forward on an already charged day cannot charge again.
  const changed = await service.save({...draft, dailyAmount: 40, debitTime: "21:00", revision: 1}, trusted);
  assert.strictEqual(changed.nextDebitAt, Date.parse("2026-11-01T16:00:00Z"));
  const unchanged = await service.save({...draft, dailyAmount: 40, debitTime: "21:00", revision: 2}, trusted);
  assert.strictEqual(unchanged.revision, 2, "An identical retry preserves the schedule");
  now = Date.parse("2026-11-03T16:00:00Z");
  // A concurrent credit is serialized with each debit, preserving every cent.
  await Promise.all([service.chargeDue(), db.runTransaction(async tx => {
    const user = await tx.get(db.doc("users/a"));
    tx.update(user.ref, {balance: Number(user.get("balance")) + 10});
  })]);
  assert.strictEqual((await db.doc("users/a").get()).get("balance"), -135.25);
  assert.strictEqual((await db.collection("transactions").get()).size, 4, "Outage catch-up retains each day's ledger");
  assert.strictEqual((await db.collection("courierNotifications").get()).size, 4);
  // A payment already due must survive disabling; future days stop.
  now = Date.parse("2026-11-04T16:00:00Z");
  const disabled = await service.save({...draft, enabled: false, revision: 2}, trusted);
  assert.strictEqual(disabled.enabled, false);
  assert.strictEqual((await db.doc("users/a").get()).get("balance"), -175.25);
  now += 86400000;
  assert.strictEqual(await service.chargeDue(), 0);
  assert.strictEqual((await db.collection("transactions").get()).size, 5);
  const reenabled = await service.save({...draft, revision: 3}, trusted);
  assert.strictEqual(reenabled.nextDebitAt, Date.parse("2026-11-06T15:00:00Z"));
  assert.strictEqual((await db.doc("users/a").get()).get("balance"), -175.25, "Disabled days are never charged retroactively");
  const competing = await Promise.allSettled([
    service.save({...draft, dailyAmount: 10, revision: 4}, trusted),
    service.save({...draft, dailyAmount: 20, revision: 4}, trusted),
  ]);
  assert.strictEqual(competing.filter(result => result.status === "fulfilled").length, 1);

  // Exercise actual deployed-style rules, including legacy and registered users.
  await db.doc("users/registered").set({role: "COURIER", selfRegistered: true, onboardingStatus: "APPROVED", balance: 0});
  const token = (uid: string) => [Buffer.from(JSON.stringify({alg: "none", typ: "JWT"})).toString("base64url"),
    Buffer.from(JSON.stringify({aud: projectId, iss: `https://securetoken.google.com/${projectId}`, sub: uid, user_id: uid,
      iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, firebase: {sign_in_provider: "custom"}})).toString("base64url"), ""].join(".");
  const rest = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents/`;
  const request = (path: string, uid?: string, fields?: Record<string, unknown>) => fetch(rest + path +
    (fields ? "?" + Object.keys(fields).map(key => `updateMask.fieldPaths=${encodeURIComponent(key)}`).join("&") : ""), {
    method: fields ? "PATCH" : "GET", headers: {"Content-Type": "application/json", ...(uid ? {Authorization: `Bearer ${token(uid)}`} : {})},
    ...(fields ? {body: JSON.stringify({fields})} : {}),
  });
  for (const uid of [undefined, "a", "admin"]) {
    for (const path of ["courierRentals/a", "courierRentals/a/audit/1", "courierRentalAdmins/rent-admin", "courierNotifications/rental_a_2026-10-31"]) {
      assert.strictEqual((await request(path, uid)).status, 403, `No direct access: ${path}`);
    }
    assert.strictEqual((await request("courierRentals/a", uid, {enabled: {booleanValue: false}})).status, 403);
    assert.strictEqual((await request("courierRentalAdmins/hacker", uid, {enabled: {booleanValue: true}})).status, 403);
    for (const key of ["rentalEnabled", "rentalDailyAmount", "rentalDebitTime", "rentalNextDebitAt", "rentalLastDebitAt", "preferredLanguage"]) {
      assert.strictEqual((await request("users/a", uid, {[key]: {integerValue: "999"}})).status, 403, `Cannot forge ${key}`);
    }
    assert.strictEqual((await request("transactions/forged", uid, {type: {stringValue: "SCOOTER_RENTAL"}})).status, 403);
  }
  const profile = await request("users/a", "a");
  assert.strictEqual(profile.status, 200, "Existing profile reads retain rental projections");
  assert.strictEqual((await request("users/a", "a", {fcmToken: {stringValue: "token"}})).status, 200,
    "Unrelated legacy profile writes remain allowed");
  const registered = (await (await request("users/registered", "registered")).json()) as {fields: Record<string, unknown>};
  assert.strictEqual((await request("users/registered", "registered", {...registered.fields, fcmToken: {stringValue: "token"}})).status, 200);
  assert.strictEqual((await request("users/registered", "registered", {...registered.fields, rentalEnabled: {booleanValue: false}})).status, 403);
  const languageService = createCourierLanguageService(db);
  await assert.rejects(languageService({language: "en", courierId: "a"}, context()));
  await assert.rejects(languageService({language: "de"}, context("a")));
  await assert.rejects(languageService({language: "tg"}, context("fake-admin")));
  const beforeLanguage = (await db.doc("users/a").get()).get("balance");
  await languageService({language: "tg", courierId: "b"}, context("a"));
  assert.strictEqual((await db.doc("users/a").get()).get("preferredLanguage"), "tg");
  assert.strictEqual((await db.doc("users/b").get()).get("preferredLanguage"), undefined, "Cannot change another courier's language");
  assert.strictEqual((await db.doc("users/a").get()).get("balance"), beforeLanguage);
  await languageService({language: "en"}, context("registered"));
  assert.strictEqual((await db.doc("users/registered").get()).get("preferredLanguage"), "en");
  console.log("Rental emulator passed: authorization, validation, exact times, daily idempotency, negative balances, concurrent credits, catch-up, edits, disable/re-enable, ledger/outbox atomicity and actual rules.");
  await admin.app().delete();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
