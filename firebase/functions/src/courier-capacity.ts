import {FieldValue, Firestore, Transaction} from "firebase-admin/firestore";
import {https} from "firebase-functions";

// Keep in sync with Android's Constants.MAX_CONCURRENT_DELIVERIES.
export const MAX_CONCURRENT_DELIVERIES = 2;

export function isActiveOrderLimit(value: unknown): value is 1 | 2 {
  return value === 1 || value === 2;
}

export function courierActiveOrderLimit(value: unknown): number {
  return isActiveOrderLimit(value) ? value : MAX_CONCURRENT_DELIVERIES;
}

/**
 * Must be the last read in a transaction that starts/assigns courier work.
 * Every admission writes the same server-only courier document, including
 * when the active-order query is empty. Concurrent requests must retry and
 * recount before committing. Counts come from actual orders, not a counter
 * that would need repairing after completion/cancellation/reassignment.
 */
export async function reserveCourierWork(
  db: Firestore,
  transaction: Transaction,
  courierId: string,
  kind: "DELIVERY" | "CHAIN" = "DELIVERY",
  excludeDeliveryId?: string
): Promise<void> {
  const courier = await transaction.get(db.collection("users").doc(courierId));
  if (!courier.exists || courier.get("role") !== "COURIER" || courier.get("isBlocked") === true ||
      (courier.get("selfRegistered") === true && courier.get("onboardingStatus") !== "APPROVED")) {
    throw new https.HttpsError("permission-denied", "Курьер не допущен к работе");
  }
  const lockRef = db.collection("courierWorkLocks").doc(courierId);
  const lock = await transaction.get(lockRef);
  const activeDeliveries = await transaction.get(db.collection("deliveries")
    .where("courierId", "==", courierId)
    .where("status", "==", "IN_PROGRESS"));
  const activeCount = activeDeliveries.docs.filter(doc => doc.id !== excludeDeliveryId).length;
  const ownOffer = !!excludeDeliveryId && lock.get("dispatchOfferDeliveryId") === excludeDeliveryId;
  const liveOffer = Number(lock.get("dispatchOfferExpiresAt") || 0) > Date.now();
  const reservedSlots = !ownOffer && liveOffer ? 1 : 0;
  const offerCapacity = Number(lock.get("dispatchOfferCapacity"));
  const courierLimit = courierActiveOrderLimit(courier.get("activeOrderLimit"));
  const capacity = liveOffer && Number.isFinite(offerCapacity) && offerCapacity >= 1
    ? Math.min(courierLimit, offerCapacity) : courierLimit;
  if (kind === "CHAIN" ? activeCount + reservedSlots > 0 : activeCount + reservedSlots >= capacity) {
    throw new https.HttpsError("already-exists", kind === "CHAIN"
      ? "Courier already has an active delivery"
      : "Courier already has the maximum number of active deliveries",
    kind === "DELIVERY" ? {reason: "ACTIVE_ORDER_LIMIT"} : undefined);
  }
  const activeChains = await transaction.get(db.collection("delivery_chains")
    .where("courierId", "==", courierId)
    .where("status", "==", "IN_PROGRESS"));
  if (!activeChains.empty) {
    throw new https.HttpsError("already-exists", "Courier already has an active chain");
  }
  transaction.set(lockRef, {revision: FieldValue.increment(1), ...(ownOffer ? {
    dispatchOfferDeliveryId: null, dispatchOfferId: null, dispatchOfferExpiresAt: null, dispatchOfferCapacity: null,
  } : {})}, {merge: true});
}
