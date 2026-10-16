import * as assert from "assert";
import * as admin from "firebase-admin";
import {getFunctions} from "firebase-admin/functions";
import {dispatchOrder, moveToOpenPool, reassignOrder, releaseOfferReservation} from "./dispatch-service";
import {expireOfferTask, offerExpiryTask} from "./offer-expiry-service";
import {toH3Cell} from "./h3-service";

async function main(): Promise<void> {
  const projectId = process.env.GCLOUD_PROJECT;
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && projectId === "demo-zaki-dispatch",
    "Only the isolated demo-zaki-dispatch Firestore emulator is allowed");
  process.env.PAYOM_API_TOKEN = "";
  process.env.ZAKI_RASHOD_COMMISSION_URL = "";
  process.env.GOOGLE_ROUTES_API_KEY = "";
  const api = await import("../index");
  const db = admin.firestore();
  const invoke = (fn: unknown, data: unknown) =>
    (fn as {run: (data: unknown, context: unknown) => Promise<any>}).run(data, {});
  const pickup = {latitude: 38.5598, longitude: 68.7870};
  let sequence = 0;
  const offeredNotifications: string[] = [];
  const notify = async (_id: string, _courier: any, deliveryId: string) => {
    if ((await db.doc(`deliveries/${deliveryId}`).get()).get("dispatchState") === "OFFERED") offeredNotifications.push(deliveryId);
  };
  const reset = async () => {
    for (const name of ["deliveries", "users", "courierWorkLocks", "delivery_chains"]) {
      const snapshot = await db.collection(name).get();
      const batch = db.batch();
      snapshot.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
    }
    await db.doc("settings/smartDispatch").set({enabled: true, minimumCandidates: 1, maxAssignmentAttempts: 3});
    offeredNotifications.length = 0;
  };
  const courier = async (fields: Record<string, unknown> = {}) => {
    const id = `courier-${++sequence}`;
    await db.doc(`users/${id}`).set({role: "COURIER", name: id, balance: 100, isOnShift: true, isBlocked: false,
      lastLocation: {...pickup, timestamp: Date.now()}, dispatchH3Cell: toH3Cell(pickup, 8), ...fields});
    return id;
  };
  const order = async (fields: Record<string, unknown> = {}) => {
    const id = `order-${++sequence}`;
    await db.doc(`deliveries/${id}`).set({orderKind: "MARKETPLACE", status: "PENDING", courierId: "", clientPhone: "",
      createdAt: Date.now(), pickup, dispatchState: "AUTO_ASSIGNMENT_PENDING", attemptedCourierIds: [],
      assignmentAttemptCount: 0, availableCourierIds: [], ...fields});
    return id;
  };
  const data = async (id: string) => (await db.doc(`deliveries/${id}`).get()).data()!;
  const accept = (deliveryId: string, courierId: string) => invoke(api.acceptMarketplaceDelivery, {deliveryId, courierId});

  await reset();
  const low = await courier({balance: 4.99}), chain = await courier(), full = await courier();
  await db.doc("delivery_chains/busy").set({courierId: chain, status: "IN_PROGRESS"});
  await order({courierId: full, status: "IN_PROGRESS"});
  await order({courierId: full, status: "IN_PROGRESS"});
  const unavailable = await order();
  await dispatchOrder(db, unavailable, notify);
  assert.strictEqual((await data(unavailable)).dispatchState, "OPEN_POOL");
  const reasons = (await db.doc(`deliveries/${unavailable}`).collection("dispatchHistory").get()).docs.map(doc => doc.get("reason"));
  assert.ok(reasons.includes("INSUFFICIENT_BALANCE") && reasons.includes("ACTIVE_CHAIN") && reasons.includes("MAX_ACTIVE_ORDERS"));
  assert.strictEqual((await data(unavailable)).assignmentAttemptCount, 0);
  assert.ok(low);
  console.log("PASS: low balance, active chain and full capacity excluded before offering");

  await reset();
  await courier();
  const shared = await order();
  await Promise.all(Array.from({length: 4}, () => dispatchOrder(db, shared, notify)));
  const firstOffer = await data(shared);
  assert.strictEqual(firstOffer.dispatchState, "OFFERED");
  assert.strictEqual(firstOffer.assignmentAttemptCount, 1);
  assert.strictEqual(offeredNotifications.length, 1);
  await db.doc("settings/smartDispatch").update({maxAssignmentAttempts: 1});
  await Promise.all([dispatchOrder(db, shared, notify), moveToOpenPool(db, shared, "STALE_SEARCH", notify)]);
  assert.strictEqual((await data(shared)).offerId, firstOffer.offerId);
  assert.strictEqual((await data(shared)).dispatchState, "OFFERED");
  console.log("PASS: concurrent/repeated search and stale fallback preserve a live offer");

  const functionsClient = getFunctions();
  const originalTaskQueue = functionsClient.taskQueue;
  const queued: Array<{payload: any; options: any}> = [];
  let failEnqueue = true;
  functionsClient.taskQueue = ((name: string) => {
    assert.strictEqual(name, "expireSmartDispatchOffer");
    return {enqueue: async (payload: unknown, options: unknown) => {
      if (failEnqueue) throw new Error("Simulated enqueue outage");
      queued.push({payload, options});
    }};
  }) as typeof originalTaskQueue;
  try {
    const change = {before: {data: () => ({dispatchState: "AUTO_ASSIGNMENT_PENDING", status: "PENDING"})},
      after: {data: () => firstOffer}};
    const trigger = (api.syncSmartDispatchOffer as unknown as {run: (change: unknown, context: unknown) => Promise<void>});
    await assert.rejects(trigger.run(change, {params: {deliveryId: shared}}), /enqueue outage/);
    failEnqueue = false;
    await trigger.run(change, {params: {deliveryId: shared}});
    assert.deepStrictEqual(queued[0].payload, offerExpiryTask(shared, firstOffer));
    assert.strictEqual(queued[0].options.scheduleTime.getTime(), firstOffer.offerExpiresAt);
    assert.strictEqual(queued[0].options.dispatchDeadlineSeconds, 120);
    await trigger.run({before: {data: () => firstOffer}, after: {data: () => firstOffer}}, {params: {deliveryId: shared}});
    assert.strictEqual(queued.length, 1, "Unrelated order writes must not enqueue another task");
  } finally {
    functionsClient.taskQueue = originalTaskQueue;
  }
  console.log("PASS: deployed trigger schedules the exact deadline and retries enqueue failures");

  await reset();
  const one = await courier();
  const a = await order(), b = await order();
  await Promise.all([dispatchOrder(db, a, notify), dispatchOrder(db, b, notify)]);
  const rows = await Promise.all([data(a), data(b)]);
  assert.strictEqual(rows.filter(row => row.dispatchState === "OFFERED").length, 1);
  const winnerId = rows[0].dispatchState === "OFFERED" ? a : b;
  const reservation = (await db.doc(`courierWorkLocks/${one}`).get()).data()!;
  assert.strictEqual(reservation.dispatchOfferDeliveryId, winnerId);
  await assert.rejects(invoke(api.startDeliveryChain, {chainId: "reserved-chain", courierId: one,
    items: [{id: "item", clientPhone: "", orderNumber: "1", sequenceOrder: 1}]}), {code: "already-exists"});
  console.log("PASS: two orders share one courier reservation; chain cannot consume reserved capacity");

  await reset();
  const limited = await courier();
  await order({courierId: limited, status: "IN_PROGRESS"});
  const reserved = await order();
  await dispatchOrder(db, reserved, notify);
  const ownTask = offerExpiryTask(reserved, await data(reserved))!;
  const pool = await order({dispatchState: "OPEN_POOL", availableCourierIds: [limited]});
  await assert.rejects(accept(pool, limited), {code: "already-exists"});
  await accept(reserved, limited);
  assert.strictEqual((await data(reserved)).status, "IN_PROGRESS");
  assert.strictEqual((await db.doc(`courierWorkLocks/${limited}`).get()).get("dispatchOfferId"), null);
  await expireOfferTask(db, ownTask, notify);
  await moveToOpenPool(db, reserved, "STALE_SEARCH", notify);
  assert.strictEqual((await data(reserved)).status, "IN_PROGRESS");
  assert.strictEqual((await data(reserved)).dispatchState, "ACCEPTED");
  console.log("PASS: own offer consumes its reserved slot; late timeout/fallback cannot undo acceptance");

  await reset();
  await db.doc("settings/smartDispatch").update({maxActiveOrdersPerCourier: 1});
  const single = await courier();
  const singleOffer = await order();
  await dispatchOrder(db, singleOffer, notify);
  const singlePool = await order({dispatchState: "OPEN_POOL", availableCourierIds: [single]});
  await assert.rejects(accept(singlePool, single), {code: "already-exists"});
  await accept(singleOffer, single);
  assert.strictEqual((await data(singleOffer)).status, "IN_PROGRESS");
  console.log("PASS: reservation also respects a configured one-order limit");

  await reset();
  const c1 = await courier(), c2 = await courier();
  const expiring = await order();
  await dispatchOrder(db, expiring, notify);
  const initial = await data(expiring);
  await assert.rejects(expireOfferTask(db, offerExpiryTask(expiring, initial)!, notify), /arrived early/);
  await reassignOrder(db, expiring, initial.offerCourierId, "EXPIRED", notify);
  assert.strictEqual((await data(expiring)).offerId, initial.offerId);
  const expiresAt = Date.now() - 1;
  await db.doc(`deliveries/${expiring}`).update({offerExpiresAt: expiresAt});
  await db.doc(`courierWorkLocks/${initial.offerCourierId}`).update({dispatchOfferExpiresAt: expiresAt});
  const task = offerExpiryTask(expiring, await data(expiring))!;
  await Promise.all([expireOfferTask(db, task, notify), expireOfferTask(db, task, notify)]);
  const next = await data(expiring);
  assert.strictEqual(next.dispatchState, "OFFERED");
  assert.strictEqual(next.assignmentAttemptCount, 2);
  assert.notStrictEqual(next.offerCourierId, initial.offerCourierId);
  assert.ok([c1, c2].includes(next.offerCourierId));
  assert.strictEqual(offeredNotifications.length, 2);
  await expireOfferTask(db, task, notify);
  await releaseOfferReservation(db, expiring, next.offerCourierId, initial.offerId);
  assert.strictEqual((await db.doc(`courierWorkLocks/${next.offerCourierId}`).get()).get("dispatchOfferId"), next.offerId);
  assert.strictEqual((await data(expiring)).offerId, next.offerId);
  await reassignOrder(db, expiring, next.offerCourierId, "DECLINED", notify);
  assert.strictEqual((await db.doc(`courierWorkLocks/${next.offerCourierId}`).get()).get("dispatchOfferId"), null);
  console.log("PASS: expiry reassigns once; early/duplicate/stale tasks and old releases are safe; decline frees reservation");

  // Change availability after candidate search, before the offering transaction.
  await reset();
  const changing = await courier();
  const changedOrder = await order();
  const originalFetch = globalThis.fetch;
  process.env.GOOGLE_ROUTES_API_KEY = "test-only-no-network";
  try {
    globalThis.fetch = async () => {
      await db.doc(`users/${changing}`).update({balance: 0});
      return new Response(JSON.stringify([{condition: "ROUTE_EXISTS", distanceMeters: 100, duration: "20s"}]));
    };
    await dispatchOrder(db, changedOrder, notify);
  } finally {
    globalThis.fetch = originalFetch;
    process.env.GOOGLE_ROUTES_API_KEY = "";
  }
  assert.strictEqual((await data(changedOrder)).assignmentAttemptCount, 0);
  assert.strictEqual((await data(changedOrder)).dispatchState, "OPEN_POOL");
  console.log("PASS: offering transaction rechecks eligibility after route calculation");

  const rest = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents/`;
  assert.strictEqual((await fetch(rest + `courierWorkLocks/${changing}`)).status, 403);
  assert.strictEqual((await fetch(rest + `courierWorkLocks/${changing}`, {method: "PATCH",
    headers: {"Content-Type": "application/json"}, body: JSON.stringify({fields: {dispatchOfferId: {stringValue: "forged"}}})})).status, 403);
  assert.strictEqual((await fetch(rest + `deliveries/${changedOrder}?updateMask.fieldPaths=offerId`, {method: "PATCH",
    headers: {"Content-Type": "application/json"}, body: JSON.stringify({fields: {offerId: {stringValue: "forged"}}})})).status, 403);
  console.log("PASS: actual Firestore rules deny client reservation access and forged offer tokens");
  await admin.app().delete();
  console.log("Smart Dispatch emulator checks passed");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
