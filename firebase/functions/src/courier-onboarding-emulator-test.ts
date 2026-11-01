import * as assert from "assert";
import * as admin from "firebase-admin";
import {https} from "firebase-functions";
import {createCourierOnboarding, courierPhone, applicationFields, PHOTO_KINDS} from "./courier-onboarding";
import {reserveCourierWork} from "./courier-capacity";
import {createShiftService} from "./shift-service";
import {setupOnboarding} from "./courier-onboarding-setup";

async function main() {
  const projectId = process.env.GCLOUD_PROJECT || "";
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && projectId === "demo-zaki-onboarding", "Only the isolated demo-zaki-onboarding emulator is allowed");
  admin.initializeApp({projectId});
  const db = admin.firestore();
  let clock = Date.now(), sequence = 0, sendCount = 0, failSms = false;
  const codes = new Map<string, string>();
  const context = (uid?: string): https.CallableContext => ({
    auth: uid ? {uid, token: {uid, sub: uid, auth_time: Math.floor(clock / 1000)} as any} : undefined,
    rawRequest: {ip: `test-ip-${++sequence}`} as any,
  });
  const service = createCourierOnboarding(db, {now: () => clock, createToken: async id => id,
    sendSms: async (phone, text) => {sendCount++; codes.set(phone, text.match(/\d{6}/)![0]); return !failSms;},
  });
  const login = async (phone: string) => {
    const challenge = await service.requestCode({phone}, context());
    const response = await service.verifyCode({phone, code: codes.get(courierPhone(phone)), challengeId: challenge.challengeId}, context());
    return {uid: response.token, challenge};
  };
  const rejected = async (request: Promise<unknown>, code?: string) => {
    await assert.rejects(request, (error: any) => !code || error.code === code);
  };
  assert.strictEqual(courierPhone("93 000 00 01"), "+992930000001");
  assert.strictEqual(courierPhone("00992 (93) 000-00-01"), "+992930000001");
  assert.throws(() => courierPhone("+79991234567"));
  assert.throws(() => applicationFields({name: "К", surname: "Т", city: "Душанбе", birthYear: "9999"}));
  await rejected(service.requestCode({phone: "930000001"}, context()), "failed-precondition");
  await db.doc("users/legacy").set({role: "COURIER", phone: "93 000 00 01", name: "Старый", balance: 123, login: "old", passwordHash: "unchanged"});
  await db.doc("users/duplicate-a").set({role: "COURIER", phone: "930000002"});
  await db.doc("users/duplicate-b").set({role: "COURIER", phone: "+992930000002"});
  await setupOnboarding(db, "", false);
  assert.strictEqual((await db.doc("courierAuthConfig/runtime").get()).exists, false, "Phone audit must be read-only");
  let verifiedReviewer = "";
  await setupOnboarding(db, "reviewer", true, async id => {verifiedReviewer = id;});
  assert.strictEqual(verifiedReviewer, "reviewer");
  assert.strictEqual((await db.doc("courierPhoneAccounts/992930000001").get()).get("uid"), "legacy");
  assert.strictEqual((await db.doc("courierPhoneAccounts/992930000002").get()).get("conflict"), true);
  await rejected(setupOnboarding(db, "reviewer", true));
  const reviewer = context("reviewer");
  await rejected(service.list({adminId: "SUPER_ADMIN"}, context()), "unauthenticated");
  await rejected(service.list({adminId: "SUPER_ADMIN"}, context("fake-admin")), "permission-denied");

  // Phone snapshots point to the exact legacy document; no balance/history migration.
  const legacy = await login("+992930000001");
  assert.strictEqual(legacy.uid, "legacy");
  assert.strictEqual((await service.getState({}, context(legacy.uid))).status, "APPROVED");
  assert.strictEqual((await db.doc("users/legacy").get()).get("balance"), 123);
  assert.strictEqual((await db.doc("users/legacy").get()).get("passwordHash"), "unchanged");
  await rejected(service.verifyCode({phone: "930000001", code: codes.get("+992930000001"), challengeId: legacy.challenge.challengeId}, context()), "permission-denied");
  await db.doc("users/legacy").update({isBlocked: true});
  clock += 61_000;
  const blocked = await service.requestCode({phone: "930000001"}, context());
  await rejected(service.verifyCode({phone: "930000001", code: codes.get("+992930000001"), challengeId: blocked.challengeId}, context()), "permission-denied");
  await db.doc("courierPhoneAccounts/992930000002").set({conflict: true, courierIds: ["a", "b"]});
  await rejected(service.requestCode({phone: "930000002"}, context()), "failed-precondition");

  // A number edited on a public legacy profile cannot mint a session for that profile.
  await db.doc("users/unindexed").set({role: "COURIER", phone: "930000003"});
  const edited = await service.requestCode({phone: "930000003"}, context());
  await rejected(service.verifyCode({phone: "930000003", code: codes.get("+992930000003"), challengeId: edited.challengeId}, context()), "permission-denied");
  assert.strictEqual((await db.doc("courierPhoneAccounts/992930000003").get()).exists, false);

  // Concurrent send requests reserve one SMS; transport failures cannot produce a valid code.
  const before = sendCount;
  const sends = await Promise.allSettled([service.requestCode({phone: "930000004"}, context()), service.requestCode({phone: "930000004"}, context())]);
  assert.strictEqual(sends.filter(result => result.status === "fulfilled").length, 1);
  assert.strictEqual(sendCount - before, 1);
  failSms = true;
  await rejected(service.requestCode({phone: "930000005"}, context()), "unavailable");
  const failed = await db.doc("courierOtpChallenges/992930000005").get();
  await rejected(service.verifyCode({phone: "930000005", code: codes.get("+992930000005"), challengeId: failed.get("challengeId")}, context()), "permission-denied");
  failSms = false;
  const expiry = await service.requestCode({phone: "930000006"}, context());
  clock += 5 * 60_000;
  await rejected(service.verifyCode({phone: "930000006", code: codes.get("+992930000006"), challengeId: expiry.challengeId}, context()), "permission-denied");
  let brute = await service.requestCode({phone: "930000007"}, context());
  const wrong = codes.get("+992930000007") === "100000" ? "100001" : "100000";
  for (let attempt = 0; attempt < 5; attempt++) await rejected(service.verifyCode({phone: "930000007", code: wrong, challengeId: brute.challengeId}, context()), "permission-denied");
  clock += 61_000;
  await rejected(service.requestCode({phone: "930000007"}, context()), "resource-exhausted");
  clock += 15 * 60_000;
  brute = await service.requestCode({phone: "930000007"}, context());
  await service.verifyCode({phone: "930000007", code: codes.get("+992930000007"), challengeId: brute.challengeId}, context());

  const applicant = await login("930000008");
  const owner = context(applicant.uid);
  assert.strictEqual((await service.getState({}, owner)).status, "DRAFT");
  assert.strictEqual((await db.doc(`users/${applicant.uid}`).get()).exists, false);
  await rejected(db.runTransaction(tx => reserveCourierWork(db, tx, applicant.uid)), "permission-denied");
  await rejected(createShiftService(db).setShift({courierId: applicant.uid, isOnShift: true}), "permission-denied");
  const fields = {name: "Новый", surname: "Курьер", birthYear: "1998", city: "Душанбе", role: "ADMIN", balance: 9999};
  await rejected(service.submit(fields, owner), "failed-precondition");
  // An envelope fixture is sufficient here; image decoding is covered on device.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 3, 4, 5, 0xff, 0xd9]).toString("base64");
  await rejected(service.savePhoto({kind: "passportFront", jpeg: "not-an-image"}, owner), "invalid-argument");
  for (const kind of PHOTO_KINDS) await service.savePhoto({kind, jpeg}, owner);
  await service.submit(fields, owner);
  await service.submit(fields, owner); // Network retry is idempotent.
  await rejected(service.savePhoto({kind: "scooter", jpeg}, owner), "failed-precondition");
  await rejected(service.detail({applicationId: applicant.uid}, context("other")), "permission-denied");
  let detail = await service.detail({applicationId: applicant.uid}, reviewer) as any;
  assert.strictEqual(detail.photos.passportFront, jpeg);
  assert.strictEqual((await service.list({status: "PENDING"}, reviewer)).applications.length, 1);
  await rejected(service.review({applicationId: applicant.uid, decision: "REJECTED", revision: detail.revision, reason: " "}, reviewer), "invalid-argument");
  await service.review({applicationId: applicant.uid, decision: "REJECTED", revision: detail.revision, reason: "Не читается паспорт"}, reviewer);
  assert.strictEqual((await service.getState({}, owner) as any).reason, "Не читается паспорт");
  await service.savePhoto({kind: "passportFront", jpeg}, owner);
  await service.submit({...fields, surname: "Исправлен"}, owner);
  await rejected(service.review({applicationId: applicant.uid, decision: "APPROVED", revision: detail.revision}, reviewer), "aborted");
  detail = await service.detail({applicationId: applicant.uid}, reviewer);
  const competing = await Promise.allSettled([
    service.review({applicationId: applicant.uid, decision: "APPROVED", revision: detail.revision}, reviewer),
    service.review({applicationId: applicant.uid, decision: "REJECTED", revision: detail.revision, reason: "Повторная проверка"}, reviewer),
  ]);
  assert.strictEqual(competing.filter(result => result.status === "fulfilled").length, 1);
  if ((await service.getState({}, owner)).status === "REJECTED") {
    await service.submit(fields, owner);
    detail = await service.detail({applicationId: applicant.uid}, reviewer);
    await service.review({applicationId: applicant.uid, decision: "APPROVED", revision: detail.revision}, reviewer);
  }
  await service.review({applicationId: applicant.uid, decision: "APPROVED", revision: detail.revision}, reviewer);
  const approved = await db.doc(`users/${applicant.uid}`).get();
  assert.strictEqual(approved.get("role"), "COURIER");
  assert.strictEqual(approved.get("balance"), 0);
  assert.strictEqual(approved.get("isOnShift"), false);
  assert.strictEqual(approved.get("passportFrontUrl"), undefined);
  assert.strictEqual(approved.get("passwordPlain"), undefined);
  assert.strictEqual((await service.getState({}, owner)).courierId, applicant.uid);
  await rejected(service.savePhoto({kind: "scooter", jpeg}, owner), "failed-precondition");
  await db.runTransaction(tx => reserveCourierWork(db, tx, applicant.uid));
  await service.manage({applicationId: applicant.uid, isBlocked: true}, reviewer);
  await rejected(service.getState({}, owner), "permission-denied");
  await rejected(db.runTransaction(tx => reserveCourierWork(db, tx, applicant.uid)), "permission-denied");
  await service.manage({applicationId: applicant.uid, isBlocked: false}, reviewer);
  await rejected(service.bindPhone({applicationId: "legacy", phone: "930000008"}, reviewer), "already-exists");
  await service.bindPhone({applicationId: "legacy", phone: "930000002", resolveConflict: true}, reviewer);
  assert.strictEqual((await db.doc("courierPhoneAccounts/992930000002").get()).get("uid"), "legacy");
  assert.strictEqual((await db.doc("courierPhoneAccounts/992930000001").get()).exists, false);

  const rest = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents/`;
  const patch = (path: string, fields: any, headers = {}) => fetch(rest + path, {method: "PATCH", headers: {"Content-Type": "application/json", ...headers}, body: JSON.stringify({fields})});
  for (const path of ["courierAuthConfig/runtime", "courierReviewAdmins/reviewer", "courierPhoneAccounts/992930000008", `courierAuthAccounts/${applicant.uid}`, `courierApplications/${applicant.uid}`, `courierApplications/${applicant.uid}/photos/passportFront`, "courierOtpChallenges/992930000008", "courierOtpLimits/daily"]) {
    assert.strictEqual((await fetch(rest + path)).status, 403, `Guest must not read ${path}`);
    assert.strictEqual((await patch(path, {status: {stringValue: "APPROVED"}})).status, 403);
  }
  assert.strictEqual((await patch(`users/${applicant.uid}?updateMask.fieldPaths=isBlocked`, {isBlocked: {booleanValue: false}})).status, 403);
  assert.strictEqual((await fetch(rest + `users/${applicant.uid}`, {method: "DELETE"})).status, 403);
  // Firestore emulator accepts unsigned test JWTs. These never leave localhost.
  const token = (id: string) => [Buffer.from(JSON.stringify({alg: "none", typ: "JWT"})).toString("base64url"), Buffer.from(JSON.stringify({aud: projectId, iss: `https://securetoken.google.com/${projectId}`, sub: id, user_id: id, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, firebase: {sign_in_provider: "custom"}})).toString("base64url"), ""].join(".");
  const ownerHeader = {Authorization: `Bearer ${token(applicant.uid)}`};
  assert.strictEqual((await fetch(rest + `courierApplications/${applicant.uid}/photos/passportFront`, {headers: ownerHeader})).status, 403, "Even an authenticated courier cannot read private document storage directly");
  assert.strictEqual((await patch(`users/${applicant.uid}?updateMask.fieldPaths=fcmToken`, {fcmToken: {stringValue: "test-device"}}, ownerHeader)).status, 200, "Courier can update their own device token");
  assert.strictEqual((await patch(`users/${applicant.uid}?updateMask.fieldPaths=onboardingStatus`, {onboardingStatus: {stringValue: "REJECTED"}}, ownerHeader)).status, 403);
  assert.strictEqual((await patch(`users/${applicant.uid}?updateMask.fieldPaths=fcmToken`, {fcmToken: {stringValue: "other-device"}}, {Authorization: `Bearer ${token("other")}`})).status, 403);
  // Deletion is reviewer-only and cannot orphan active work or restore an old identity.
  const deletion = {applicationId: applicant.uid};
  await rejected(service.remove({...deletion, adminId: "SUPER_ADMIN"}, context()), "unauthenticated");
  await rejected(service.remove(deletion, context("fake-admin")), "permission-denied");
  await rejected(service.remove({applicationId: "legacy"}, reviewer), "not-found");
  await rejected(service.remove({applicationId: "../reviewer"}, reviewer), "invalid-argument");
  const deliveryRef = db.doc("deliveries/deletion-active");
  const chainRef = db.doc("delivery_chains/deletion-active");
  await deliveryRef.set({courierId: applicant.uid, status: "IN_PROGRESS"});
  await rejected(service.remove(deletion, reviewer), "failed-precondition");
  assert.strictEqual((await db.doc(`users/${applicant.uid}`).get()).exists, true);
  await deliveryRef.update({status: "COMPLETED"});
  await chainRef.set({courierId: applicant.uid, status: "IN_PROGRESS"});
  await rejected(service.remove(deletion, reviewer), "failed-precondition");
  await chainRef.update({status: "COMPLETED"});
  const transactionRef = db.doc("transactions/deletion-history");
  await transactionRef.set({courierId: applicant.uid, amount: 17});
  clock += 61_000;
  const beforeDeleteCode = await service.requestCode({phone: "930000008"}, context());
  const removals = await Promise.all([service.remove(deletion, reviewer), service.remove(deletion, reviewer)]);
  assert.ok(removals.every(result => result.success));
  assert.strictEqual((await db.doc(`users/${applicant.uid}`).get()).exists, false);
  assert.strictEqual((await db.doc(`courierApplications/${applicant.uid}`).get()).exists, false);
  assert.strictEqual((await db.collection(`courierApplications/${applicant.uid}/photos`).get()).empty, true);
  const deletedAccount = await db.doc(`courierAuthAccounts/${applicant.uid}`).get();
  assert.strictEqual(deletedAccount.get("disabled"), true);
  assert.strictEqual(deletedAccount.get("deletedBy"), "reviewer");
  assert.strictEqual((await db.doc("courierPhoneAccounts/992930000008").get()).exists, false);
  assert.strictEqual((await db.doc("courierOtpChallenges/992930000008").get()).get("status"), "REVOKED");
  assert.strictEqual((await deliveryRef.get()).get("status"), "COMPLETED");
  assert.strictEqual((await chainRef.get()).get("status"), "COMPLETED");
  assert.strictEqual((await transactionRef.get()).get("amount"), 17);
  await rejected(service.getState({}, owner), "permission-denied");
  await rejected(service.submit(fields, owner), "permission-denied");
  await rejected(service.savePhoto({kind: "scooter", jpeg}, owner), "permission-denied");
  await rejected(service.review({applicationId: applicant.uid, decision: "APPROVED", revision: detail.revision}, reviewer), "not-found");
  await rejected(service.verifyCode({phone: "930000008", code: codes.get("+992930000008"), challengeId: beforeDeleteCode.challengeId}, context()), "permission-denied");
  clock += 61_000;
  const registeredAgain = await login("930000008");
  assert.notStrictEqual(registeredAgain.uid, applicant.uid, "Re-registration creates a new identity requiring approval");
  assert.strictEqual((await service.getState({}, context(registeredAgain.uid))).status, "DRAFT");
  await rejected(db.runTransaction(tx => reserveCourierWork(db, tx, applicant.uid)), "permission-denied");
  assert.strictEqual((await service.list({status: "APPROVED"}, reviewer)).applications.length, 0);
  assert.strictEqual((await db.doc(`users/${applicant.uid}`).get()).exists, false);
  await db.doc("courierAuthConfig/runtime").update({smsDailyLimit: 1});
  await rejected(service.requestCode({phone: "930000009"}, context()), "resource-exhausted");
  console.log("Onboarding emulator checks passed: OTP expiry/replay/locking/send races, legacy identity, duplicate phones, private photos, rejection/resubmission, competing reviews, admission and actual Firestore rules.");
  await admin.app().delete();
}
main().catch(error => {console.error(error); process.exitCode = 1;});
