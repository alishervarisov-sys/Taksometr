import {FieldValue, Firestore, Transaction} from "firebase-admin/firestore";
import {https} from "firebase-functions";

// Keep in sync with Android's Constants.MAX_CONCURRENT_DELIVERIES.
export const MAX_CONCURRENT_DELIVERIES = 2;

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
  const lockRef = db.collection("courierWorkLocks").doc(courierId);
  await transaction.get(lockRef);
  const activeDeliveries = await transaction.get(db.collection("deliveries")
    .where("courierId", "==", courierId)
    .where("status", "==", "IN_PROGRESS"));
  const activeCount = activeDeliveries.docs.filter(doc => doc.id !== excludeDeliveryId).length;
  if (kind === "CHAIN" ? activeCount > 0 : activeCount >= MAX_CONCURRENT_DELIVERIES) {
    throw new https.HttpsError("already-exists", kind === "CHAIN"
      ? "Courier already has an active delivery"
      : "Courier already has the maximum number of active deliveries");
  }
  const activeChains = await transaction.get(db.collection("delivery_chains")
    .where("courierId", "==", courierId)
    .where("status", "==", "IN_PROGRESS"));
  if (!activeChains.empty) {
    throw new https.HttpsError("already-exists", "Courier already has an active chain");
  }
  transaction.set(lockRef, {revision: FieldValue.increment(1)}, {merge: true});
}
