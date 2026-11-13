import * as assert from "assert";
import * as admin from "firebase-admin";

async function main(): Promise<void> {
  const projectId = process.env.GCLOUD_PROJECT;
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && projectId === "demo-zaki-acceptance",
    "Only the isolated demo-zaki-acceptance Firestore emulator is allowed");
  // Seed no push tokens/locations and disable every external integration.
  process.env.PAYOM_API_TOKEN = "";
  process.env.ZAKI_RASHOD_COMMISSION_URL = "";
  const api = await import("./index");
  const db = admin.firestore();
  const invoke = (fn: unknown, data: unknown, context: unknown = {}) =>
    (fn as {run: (data: unknown, context: unknown) => Promise<any>}).run(data, context);
  await db.doc("users/admin").set({role: "ADMIN"});
  let sequence = 0;
  const courier = async () => {
    const id = `courier-${++sequence}`;
    await db.doc(`users/${id}`).set({role: "COURIER", name: id, balance: 100, isBlocked: false, isOnShift: true, isOnline: true});
    return id;
  };
  const order = async (eligible: string[], owner = "") => {
    const id = `order-${++sequence}`;
    await db.doc(`deliveries/${id}`).set({orderKind: "MARKETPLACE", status: owner ? "IN_PROGRESS" : "PENDING",
      courierId: owner, courierName: owner, availableCourierIds: eligible, createdAt: Date.now(), clientPhone: ""});
    return id;
  };
  const accept = (deliveryId: string, courierId: string) => invoke(api.acceptMarketplaceDelivery, {deliveryId, courierId});
  const activeCount = async (courierId: string) => (await db.collection("deliveries")
    .where("courierId", "==", courierId).where("status", "==", "IN_PROGRESS").get()).size;
  const oneWinner = async (requests: Promise<unknown>[], code: string) => {
    const outcomes = await Promise.allSettled(requests);
    assert.strictEqual(outcomes.filter(row => row.status === "fulfilled").length, 1, JSON.stringify(outcomes));
    const rejected = outcomes.find(row => row.status === "rejected") as PromiseRejectedResult;
    assert.strictEqual(rejected.reason.code, code);
    return outcomes;
  };

  // Two couriers must never share an order, even if both saw it as PENDING.
  const first = await courier(), second = await courier();
  const shared = await order([first, second]);
  const race = await oneWinner([accept(shared, first), accept(shared, second)], "failed-precondition");
  const winner = race[0].status === "fulfilled" ? first : second;
  const accepted = (await db.doc(`deliveries/${shared}`).get()).data()!;
  assert.strictEqual(accepted.courierId, winner);
  assert.strictEqual(accepted.status, "IN_PROGRESS");
  assert.deepStrictEqual(accepted.availableCourierIds, [winner]);
  console.log("PASS: two couriers, one order, one winner");

  // One remaining slot is shared across EVERY delivery admission endpoint.
  type Competitor = (courierId: string, deliveryId: string) => Promise<unknown>;
  const competitors: Array<[string, Competitor]> = [
    ["accept", (courierId, deliveryId) => accept(deliveryId, courierId)],
    ["create", courierId => invoke(api.createDelivery, {courierId, clientPhone: "992900000001"})],
    ["admin assign", (courierId, deliveryId) => invoke(api.adminAssignOrderToCourier, {adminId: "admin", deliveryId, courierId})],
    ["admin reassign", (newCourierId, deliveryId) => invoke(api.adminReassignOrder, {adminId: "admin", deliveryId, newCourierId})],
    ["admin edit", (courierId, deliveryId) => invoke(api.adminUpdateMarketplaceDelivery, {adminId: "admin", deliveryId, courierId,
      clientPhone: "992900000001", pickup: {latitude: 38.56, longitude: 68.77}, deliveryType: "default"})],
  ];
  for (const [name, compete] of competitors) {
    const id = await courier();
    await order([id], id);
    const a = await order([id]);
    const previousOwner = name === "admin reassign" ? await courier() : "";
    const b = await order([id], previousOwner);
    await oneWinner([accept(a, id), compete(id, b)], "already-exists");
    assert.strictEqual(await activeCount(id), 2, `${name} must share the courier limit`);
    assert.strictEqual((await db.doc(`courierWorkLocks/${id}`).get()).get("revision"), 1);
    if (previousOwner) {
      assert.strictEqual(await activeCount(previousOwner), (await db.doc(`deliveries/${b}`).get()).get("courierId") === previousOwner ? 1 : 0);
    }
    console.log(`PASS: acceptance vs ${name}, limit stays at two`);
  }

  // An empty query still needs a common serialization document.
  const empty = await courier();
  const burst = await Promise.all([order([empty]), order([empty]), order([empty])]);
  const burstResults = await Promise.allSettled(burst.map(id => accept(id, empty)));
  assert.strictEqual(burstResults.filter(row => row.status === "fulfilled").length, 2);
  const burstRejected = burstResults.find(row => row.status === "rejected") as PromiseRejectedResult;
  assert.strictEqual(burstRejected.reason.code, "already-exists");
  assert.strictEqual(await activeCount(empty), 2);
  assert.strictEqual((await db.doc(`courierWorkLocks/${empty}`).get()).get("revision"), 2);

  // Capacity is derived from orders, so cancelling frees a slot immediately.
  const acceptedId = burst.find((_, i) => burstResults[i].status === "fulfilled")!;
  await invoke(api.cancelDelivery, {deliveryId: acceptedId, courierId: empty});
  const pendingId = burst.find((_, i) => burstResults[i].status === "rejected")!;
  await accept(pendingId, empty);
  assert.strictEqual(await activeCount(empty), 2);
  // Editing an already-assigned order at the limit must not reserve a third slot.
  await invoke(api.adminUpdateMarketplaceDelivery, {adminId: "admin", deliveryId: pendingId, courierId: empty,
    clientPhone: "992900000001", pickup: {latitude: 38.56, longitude: 68.77}, deliveryType: "default"});
  assert.strictEqual(await activeCount(empty), 2);
  assert.strictEqual((await db.doc(`courierWorkLocks/${empty}`).get()).get("revision"), 3);
  console.log("PASS: empty-capacity burst, cancellation, and editing at capacity");

  const limited = await courier();
  const updateLimit = (activeOrderLimit: unknown, uid?: string) => invoke(api.setCourierActiveOrderLimit,
    {courierId: limited, activeOrderLimit}, uid ? {auth: {uid}} : {});
  await db.doc("courierReviewAdmins/limit-admin").set({enabled: true});
  await assert.rejects(updateLimit(1), {code: "unauthenticated"});
  await assert.rejects(updateLimit(1, limited), {code: "permission-denied"});
  await assert.rejects(updateLimit("1", "limit-admin"), {code: "invalid-argument"});
  assert.deepStrictEqual(await updateLimit(1, "limit-admin"), {activeOrderLimit: 1});
  const limitedOrders = await Promise.all([order([limited]), order([limited]), order([limited])]);
  const limitedRace = await oneWinner(limitedOrders.slice(0, 2).map(id => accept(id, limited)), "already-exists");
  const firstLimitedOrder = limitedOrders[limitedRace[0].status === "fulfilled" ? 0 : 1];
  await assert.rejects(invoke(api.adminAssignOrderToCourier,
    {adminId: "admin", courierId: limited, deliveryId: limitedOrders[2]}), {code: "already-exists"});
  await updateLimit(2, "limit-admin");
  await accept(limitedOrders[2], limited);
  await updateLimit(1, "limit-admin");
  assert.strictEqual(await activeCount(limited), 2, "Lowering the limit preserves accepted orders");
  await invoke(api.cancelDelivery, {deliveryId: firstLimitedOrder, courierId: limited});
  const remainingOffer = limitedOrders[limitedRace[0].status === "fulfilled" ? 1 : 0];
  await assert.rejects(accept(remainingOffer, limited), {code: "already-exists"});
  await invoke(api.cancelDelivery, {deliveryId: limitedOrders[2], courierId: limited});
  await accept(remainingOffer, limited);
  console.log("PASS: authorized courier limit, parallel acceptance, admin assignment, and lowering the limit");

  // Chains and deliveries are mutually exclusive and use the same admission lock.
  const items = [{id: "chain-item", clientPhone: "", orderNumber: "1", sequenceOrder: 1}];
  const chainCourier = await courier();
  const chainOrder = await order([chainCourier]);
  await oneWinner([accept(chainOrder, chainCourier),
    invoke(api.startDeliveryChain, {chainId: "courier-chain", courierId: chainCourier, items})], "already-exists");
  const chainCount = async (courierId: string) => (await db.collection("delivery_chains")
    .where("courierId", "==", courierId).where("status", "==", "IN_PROGRESS").get()).size;
  assert.strictEqual(await activeCount(chainCourier) + await chainCount(chainCourier), 1);
  const twoChains = await courier();
  await oneWinner([invoke(api.startDeliveryChain, {chainId: "second-chain", courierId: twoChains, items: [{...items[0], id: "second-chain-item"}]}),
    invoke(api.adminCreateDeliveryChain, {adminId: "admin", courierId: twoChains, items})], "already-exists");
  assert.strictEqual(await chainCount(twoChains), 1);
  const chainItems = await db.collection("chain_delivery_items").get();
  for (const doc of chainItems.docs) {
    assert.strictEqual((await db.doc(`delivery_chains/${doc.get("chainId")}`).get()).exists, true);
  }
  console.log("PASS: delivery vs chain, and courier vs admin chain creation");

  // Returning an order broadcasts a fresh new-order push to the entire public
  // pool, including its former owner. FCM is mocked; no real pushes are sent.
  const formerOwner = await courier(), recipient = await courier(), legacyShift = await courier();
  const offShift = await courier(), blocked = await courier();
  for (const id of [formerOwner, recipient, legacyShift, offShift, blocked]) {
    await db.doc(`users/${id}`).update({fcmToken: `fake-${id}`});
  }
  await db.doc(`users/${legacyShift}`).update({isOnShift: admin.firestore.FieldValue.delete()});
  await db.doc(`users/${offShift}`).update({isOnShift: false});
  await db.doc(`users/${blocked}`).update({isBlocked: true});
  await db.doc("users/admin").update({fcmToken: "fake-admin", isBlocked: false, isOnShift: true});
  const messaging = admin.messaging();
  const originalSend = messaging.send;
  const pushes: admin.messaging.Message[] = [];
  messaging.send = async message => { pushes.push(message); return "fake-message"; };
  const release = (deliveryId: string) => invoke(api.adminReleaseOrderToMarketplace, {adminId: "admin", deliveryId});
  try {
    const releasedId = await order([formerOwner], formerOwner);
    const createdAt = Date.now() - 60000;
    await db.doc(`deliveries/${releasedId}`).update({createdAt, assignedByAdmin: true,
      acceptedAt: createdAt, acceptanceDurationMs: 100, startTime: createdAt,
      pickup: {address: "Склад", latitude: 38.56, longitude: 68.77},
      destination: {address: "Магазин", latitude: 38.57, longitude: 68.78}});
    const result = await release(releasedId);
    const released = (await db.doc(`deliveries/${releasedId}`).get()).data()!;
    assert.strictEqual(released.status, "PENDING");
    assert.strictEqual(released.adminOrderStage, "NEW");
    assert.strictEqual(released.courierId, "");
    assert.strictEqual(released.acceptedAt, null);
    assert.strictEqual(released.acceptanceDurationMs, null);
    assert.strictEqual(released.startTime, null);
    assert.strictEqual(released.assignedByAdmin, false);
    assert.strictEqual(released.createdAt, createdAt, "Keep original order history");
    assert.strictEqual(released.dispatchState, "OPEN_POOL");
    assert.strictEqual(result.availableCouriers, released.availableCourierIds.length);
    for (const id of [formerOwner, recipient, legacyShift]) assert.ok(released.availableCourierIds.includes(id));
    for (const id of [offShift, blocked, "admin"]) assert.ok(!released.availableCourierIds.includes(id));
    const newOrderPushes = pushes.filter(message => message.data?.type === "ADMIN_MARKETPLACE_ORDER");
    assert.deepStrictEqual(newOrderPushes.map(message => (message as admin.messaging.TokenMessage).token).sort(),
      [formerOwner, recipient, legacyShift].map(id => `fake-${id}`).sort());
    for (const message of newOrderPushes) {
      assert.strictEqual(message.data?.deliveryId, releasedId);
      assert.strictEqual(message.notification?.title, "Новый заказ");
      assert.strictEqual(message.notification?.body, "Заказ: Склад → Магазин");
      assert.strictEqual(message.android?.priority, "high");
      assert.strictEqual(message.android?.notification?.channelId, "zaki_new_orders");
      assert.strictEqual(message.android?.notification?.sound, "notice8");
    }
    assert.ok(pushes.some(message => message.data?.type === "ORDER_RELEASED" &&
      (message as admin.messaging.TokenMessage).token === `fake-${formerOwner}`));
    const archived = await db.collection("courierNotifications").where("courierId", "==", formerOwner).get();
    assert.ok(archived.docs.some(doc => doc.get("type") === "ADMIN_MARKETPLACE_ORDER" &&
      doc.get("payload.deliveryId") === releasedId));
    await accept(releasedId, recipient);
    assert.strictEqual((await db.doc(`deliveries/${releasedId}`).get()).get("courierId"), recipient);

    // A released personal offer must not reserve capacity, reject another
    // courier, or be reassigned by its previously queued expiry task.
    const offeredId = await order([formerOwner]);
    const expiresAt = Date.now() - 1;
    await db.doc(`deliveries/${offeredId}`).update({dispatchState: "OFFERED",
      offerCourierId: formerOwner, offerId: "old-offer", offerExpiresAt: expiresAt});
    const lockRef = db.doc(`courierWorkLocks/${formerOwner}`);
    await lockRef.set({dispatchOfferDeliveryId: offeredId, dispatchOfferId: "old-offer",
      dispatchOfferExpiresAt: expiresAt, dispatchOfferCapacity: 2});
    await release(offeredId);
    assert.strictEqual((await lockRef.get()).get("dispatchOfferDeliveryId"), null);
    const {expireOfferTask} = await import("./dispatch/offer-expiry-service");
    await expireOfferTask(db, {deliveryId: offeredId, courierId: formerOwner, offerId: "old-offer", expiresAt},
      async () => { throw new Error("Old offer must not notify/reassign"); });
    assert.strictEqual((await db.doc(`deliveries/${offeredId}`).get()).get("dispatchState"), "OPEN_POOL");
    await accept(offeredId, recipient);
    assert.strictEqual((await db.doc(`deliveries/${offeredId}`).get()).get("courierId"), recipient);

    await db.doc(`deliveries/${offeredId}`).update({offerCourierId: formerOwner, offerId: "old-offer"});
    await lockRef.set({dispatchOfferDeliveryId: "different-order", dispatchOfferId: "new-offer"});
    await release(offeredId);
    assert.strictEqual((await lockRef.get()).get("dispatchOfferId"), "new-offer");

    for (const status of ["COMPLETED", "CANCELLED"]) {
      const terminal = await order([formerOwner], formerOwner);
      await db.doc(`deliveries/${terminal}`).update({status});
      const beforePushes = pushes.length;
      await assert.rejects(release(terminal), (error: any) => error.code === "failed-precondition");
      assert.strictEqual((await db.doc(`deliveries/${terminal}`).get()).get("status"), status);
      assert.strictEqual(pushes.length, beforePushes);
    }
    console.log("PASS: release broadcasts to all eligible couriers, clears offers and preserves terminal orders");
  } finally {
    messaging.send = originalSend;
  }

  // Exercise actual deployed-format rules through unauthenticated REST, not Admin SDK.
  const rest = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents/`;
  const guest = async (path: string, fields?: Record<string, unknown>, method = fields ? "PATCH" : "GET") => {
    const response = await fetch(rest + path, {method, headers: {"Content-Type": "application/json"},
      ...(fields ? {body: JSON.stringify({fields})} : {})});
    return response.status;
  };
  for (const id of ["ordinary", "protected", "legacy"]) {
    await db.doc(`deliveries/${id}`).set({status: "IN_PROGRESS", courierId: winner,
      ...(id === "ordinary" ? {requiresRecipientCode: false, requiresDeliveryPhoto: false} : {}),
      ...(id === "protected" ? {requiresRecipientCode: true, requiresDeliveryPhoto: true} : {})});
    assert.strictEqual(await guest(`deliveries/${id}`), 200);
    const forbidden: Record<string, unknown> = {
      courierId: {stringValue: "intruder"}, status: {stringValue: "PENDING"},
      orderKind: {stringValue: "OTHER"}, availableCourierIds: {arrayValue: {values: [{stringValue: "intruder"}]}},
      adminOrderStage: {stringValue: "ACCEPTED"}, acceptedAt: {integerValue: "1"},
      offerCourierId: {stringValue: "intruder"}, requiresRecipientCode: {booleanValue: false},
    };
    for (const [field, value] of Object.entries(forbidden)) {
      // requiresRecipientCode=false is unchanged on ordinary orders; attempt true instead.
      const attempt = field === "requiresRecipientCode" ? {booleanValue: id !== "protected"} : value;
      assert.strictEqual(await guest(`deliveries/${id}?updateMask.fieldPaths=${field}`, {[field]: attempt}), 403, `${id}: ${field}`);
    }
    assert.strictEqual(await guest(`deliveries/${id}`, {distanceMeters: {doubleValue: 1}}), 403, "Replacement cannot remove ownership/status");
    const meterFields = {distanceMeters: {doubleValue: 100}, liveCost: {doubleValue: 10},
      currentSpeedKmh: {doubleValue: 5}, maxSpeedKmh: {doubleValue: 10}, route: {arrayValue: {values: []}}};
    const masks = Object.keys(meterFields).map(key => `updateMask.fieldPaths=${key}`).join("&");
    assert.strictEqual(await guest(`deliveries/${id}?${masks}`, meterFields), 200, "Android meter and route remain writable");
    assert.strictEqual(await guest(`deliveries/${id}`, undefined, "DELETE"), 403);
  }
  assert.strictEqual(await guest("deliveries/forged", {status: {stringValue: "IN_PROGRESS"}, courierId: {stringValue: winner}}), 403);
  assert.strictEqual(await guest("deliveries/forged-meter", {distanceMeters: {doubleValue: 1}}), 403);
  assert.strictEqual(await guest(`courierWorkLocks/${empty}`), 403);
  assert.strictEqual(await guest(`courierWorkLocks/${empty}`, {revision: {integerValue: "0"}}), 403);
  assert.strictEqual(await guest(`users/${limited}?updateMask.fieldPaths=activeOrderLimit`,
    {activeOrderLimit: {integerValue: "2"}}), 403);
  console.log("PASS: direct takeover/create/status/offer/lock writes denied; route and meter writes allowed");
  await admin.app().delete();
  console.log("Delivery acceptance, courier capacity and Firestore rules emulator checks passed");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
