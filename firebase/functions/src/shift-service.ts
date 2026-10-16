import * as admin from "firebase-admin";
import * as functions from "firebase-functions";

const DAY = 86400000;
const OFFSET = 5 * 3600000;
export function dayRange(day: unknown) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new functions.https.HttpsError("invalid-argument", "Укажите дату");
  const start = Date.parse(`${day}T00:00:00+05:00`);
  if (!Number.isFinite(start) || new Date(start + OFFSET).toISOString().slice(0, 10) !== day) throw new functions.https.HttpsError("invalid-argument", "Некорректная дата");
  return {start, end: start + DAY};
}
export function shiftDuration(sessions: Array<{startAt: number; endAt?: number | null}>, start: number, end: number, now: number): number {
  const ranges = sessions.map(row => [Math.max(start, row.startAt), Math.min(end, row.endAt ?? now, now)])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((a, b) => a[0] - b[0]);
  let total = 0, previousEnd = start;
  for (const [a, b] of ranges) { total += Math.max(0, b - Math.max(a, previousEnd)); previousEnd = Math.max(previousEnd, b); }
  return total;
}
export function deliveryTotals(rows: Array<Record<string, any>>) {
  const completed = rows.filter(row => row.status === "COMPLETED");
  const grossCents = completed.reduce((sum, row) => sum + Math.round(Number(row.cost || 0) * 100), 0);
  const commissionCents = completed.reduce((sum, row) => sum + Math.round(Number(row.commission || 0) * 100), 0);
  return {deliveryCount: completed.length, gross: grossCents / 100, commission: commissionCents / 100, net: (grossCents - commissionCents) / 100};
}

export function createShiftService(db: admin.firestore.Firestore) {
  function userId(value: unknown): string {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new functions.https.HttpsError("invalid-argument", "Некорректный курьер");
    return value;
  }
  async function setShift(data: any) {
    const courierId = userId(data?.courierId);
    if (typeof data?.isOnShift !== "boolean") throw new functions.https.HttpsError("invalid-argument", "Укажите статус смены");
    const userRef = db.collection("users").doc(courierId);
    const newSession = userRef.collection("shiftSessions").doc();
    return db.runTransaction(async tx => {
      const user = await tx.get(userRef);
      // Admin edits may race an asynchronous trigger; never revert a newer switch.
      if (data.expectedFlag !== undefined && (user.get("isOnShift") !== false) !== data.expectedFlag) return {success: true};
      if (!user.exists || user.get("role") !== "COURIER" || (data.isOnShift && (user.get("isBlocked") === true ||
          (user.get("selfRegistered") === true && user.get("onboardingStatus") !== "APPROVED")))) {
        throw new functions.https.HttpsError("permission-denied", "Курьер недоступен");
      }
      const activeId = user.get("activeShiftSessionId");
      const activeRef = activeId ? userRef.collection("shiftSessions").doc(activeId) : null;
      const active = activeRef ? await tx.get(activeRef) : null;
      const now = Date.now();
      if (data.isOnShift) {
        if (!active?.exists || active.get("endAt") != null) {
          tx.set(newSession, {startAt: now, endAt: null});
          tx.update(userRef, {isOnShift: true, activeShiftSessionId: newSession.id, shiftTrackingSince: user.get("shiftTrackingSince") || now});
        } else if (user.get("isOnShift") !== true) tx.update(userRef, {isOnShift: true});
      } else {
        if (activeRef && active?.exists && active.get("endAt") == null) tx.update(activeRef, {endAt: now});
        tx.update(userRef, {isOnShift: false, activeShiftSessionId: null});
      }
      return {success: true};
    });
  }
  // Use the current document value to ignore stale/retried trigger deliveries.
  async function reconcile(courierId: string) {
    const current = await db.collection("users").doc(courierId).get();
    if (!current.exists || current.get("role") !== "COURIER") return;
    const flag = current.get("isOnShift") !== false;
    if (flag && current.get("isBlocked") === true) return;
    await setShift({courierId, isOnShift: flag, expectedFlag: flag});
  }
  async function summary(data: any) {
    const courierId = userId(data?.courierId);
    const range = dayRange(data?.day);
    const userRef = db.collection("users").doc(courierId);
    const user = await userRef.get();
    if (!user.exists || user.get("role") !== "COURIER" || user.get("isBlocked") === true) throw new functions.https.HttpsError("permission-denied", "Курьер недоступен");
    const [sessions, open, orders] = await Promise.all([
      userRef.collection("shiftSessions").where("endAt", ">=", range.start).get(),
      userRef.collection("shiftSessions").where("endAt", "==", null).get(),
      db.collection("deliveries").where("courierId", "==", courierId).where("endTime", ">=", range.start).where("endTime", "<", range.end).select("status", "cost", "commission").get(),
    ]);
    const now = Date.now();
    const rows = [...sessions.docs, ...open.docs].map(doc => doc.data() as {startAt: number; endAt?: number});
    return {...deliveryTotals(orders.docs.map(doc => doc.data())), day: data.day,
      shiftMillis: shiftDuration(rows, range.start, range.end, now), shiftTrackingSince: user.get("shiftTrackingSince") || null,
      isOnShift: user.get("isOnShift") !== false, calculatedAt: now};
  }
  return {setShift, reconcile, summary};
}
