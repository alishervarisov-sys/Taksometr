import {Firestore} from "firebase-admin/firestore";
import {reassignOrder} from "./dispatch-service";

export type OfferExpiryTask = {deliveryId: string; courierId: string; offerId: string; expiresAt: number};

export function offerExpiryTask(deliveryId: string, order: any): OfferExpiryTask | null {
  if (order?.status !== "PENDING" || order.dispatchState !== "OFFERED" ||
      !order.offerCourierId || !order.offerId || !Number.isFinite(order.offerExpiresAt)) return null;
  return {deliveryId, courierId: order.offerCourierId, offerId: order.offerId, expiresAt: order.offerExpiresAt};
}

export async function expireOfferTask(
  db: Firestore,
  task: OfferExpiryTask,
  notify: (courierId: string, courier: any, deliveryId: string) => Promise<void>
): Promise<void> {
  if (!task || !task.deliveryId || !task.courierId || !task.offerId || !Number.isFinite(task.expiresAt)) {
    throw new Error("Invalid dispatch expiry task");
  }
  const snapshot = await db.collection("deliveries").doc(task.deliveryId).get();
  const current = offerExpiryTask(task.deliveryId, snapshot.data());
  // At-least-once delivery and old tasks after acceptance/reassignment are safe.
  if (!current || current.offerId !== task.offerId || current.courierId !== task.courierId ||
      current.expiresAt !== task.expiresAt) return;
  if (Date.now() < current.expiresAt) throw new Error("Offer expiry task arrived early; retry");
  await reassignOrder(db, task.deliveryId, task.courierId, "EXPIRED", notify, task.offerId);
}
