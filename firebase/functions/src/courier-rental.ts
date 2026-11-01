import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {parseTopUpAmount} from "./balance-service";

const DAY = 86400000;
const OFFSET = 5 * 3600000;
const fail = (code: functions.https.FunctionsErrorCode, message: string): never => {
  throw new functions.https.HttpsError(code, message);
};
const idOf = (value: unknown): string => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value)
  ? value : fail("invalid-argument", "Некорректный курьер");
export const rentalDate = (time: number) => new Date(time + OFFSET).toISOString().slice(0, 10);
export function rentalTime(value: unknown): string {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    return fail("invalid-argument", "Укажите время списания ЧЧ:ММ по Душанбе");
  }
  return value;
}
export function nextRentalDebit(now: number, time: string, lastChargedDate = ""): number {
  const [hour, minute] = rentalTime(time).split(":").map(Number);
  let next = Math.floor((now + OFFSET) / DAY) * DAY - OFFSET + (hour * 60 + minute) * 60000;
  if (next <= now || rentalDate(next) <= lastChargedDate) next += DAY;
  return next;
}

/** Private authoritative settings; user fields are read-only profile projections. */
export function createCourierRentalService(db: admin.firestore.Firestore, clock = () => Date.now()) {
  async function requireAdmin(context: functions.https.CallableContext) {
    const uid = context.auth?.uid;
    if (!uid) return fail("unauthenticated", "Войдите в подтверждённую учётную запись администратора");
    const [explicit, reviewer] = await Promise.all([
      db.collection("courierRentalAdmins").doc(uid).get(), db.collection("courierReviewAdmins").doc(uid).get(),
    ]);
    const grant = explicit.exists ? explicit : reviewer;
    if (grant.get("enabled") !== true || (Array.isArray(grant.get("cityKeys")) && grant.get("cityKeys").length)) {
      return fail("permission-denied", "Нет доступа к аренде. Нужна подтверждённая учётная запись администратора всех городов");
    }
    return uid;
  }
  function view(doc: admin.firestore.DocumentSnapshot) {
    return {enabled: doc.get("enabled") === true, dailyAmount: doc.get("dailyAmount") || 0,
      debitTime: doc.get("debitTime") || "20:00", revision: doc.get("revision") || 0,
      nextDebitAt: doc.get("nextDebitAt") || 0, lastDebitAt: doc.get("lastDebitAt") || 0};
  }
  async function get(data: any, context: functions.https.CallableContext) {
    await requireAdmin(context);
    const courierId = idOf(data?.courierId);
    const [courier, config] = await Promise.all([
      db.collection("users").doc(courierId).get(), db.collection("courierRentals").doc(courierId).get(),
    ]);
    if (!courier.exists || courier.get("role") !== "COURIER") return fail("not-found", "Курьер не найден");
    return view(config);
  }
  // One atomic debit per courier/local calendar date, including catch-up after
  // scheduler outages. Balance, ledger, notification and cursor commit together.
  async function chargeOne(courierId: string): Promise<boolean> {
    const configRef = db.collection("courierRentals").doc(idOf(courierId));
    const userRef = db.collection("users").doc(courierId);
    return db.runTransaction(async tx => {
      const config = await tx.get(configRef);
      const due = config.get("nextDebitAt"), now = clock();
      if (!config.exists || config.get("enabled") !== true || typeof due !== "number" || due > now) return false;
      const courier = await tx.get(userRef);
      if (!courier.exists || courier.get("role") !== "COURIER") {
        tx.update(configRef, {enabled: false, nextDebitAt: null, stoppedReason: "COURIER_MISSING"});
        return false;
      }
      const day = rentalDate(due), entryId = `rental_${courierId}_${day}`;
      const ledgerRef = db.collection("transactions").doc(entryId);
      const ledger = await tx.get(ledgerRef);
      const next = due + DAY;
      if (ledger.exists || day <= (config.get("lastChargedDate") || "")) {
        tx.update(configRef, {nextDebitAt: next});
        tx.update(userRef, {rentalNextDebitAt: next});
        return true;
      }
      const amount = parseTopUpAmount(config.get("dailyAmount"));
      const balance = Number(courier.get("balance") || 0);
      if (!Number.isFinite(balance)) return fail("failed-precondition", "Некорректный баланс курьера");
      const balanceAfter = (Math.round(balance * 100) - Math.round(amount * 100)) / 100;
      const description = `Аренда скутера за ${day}`;
      tx.update(userRef, {balance: balanceAfter, rentalNextDebitAt: next, rentalLastDebitAt: now});
      tx.update(configRef, {nextDebitAt: next, lastChargedDate: day, lastDebitAt: now});
      tx.set(ledgerRef, {courierId, courierName: courier.get("name") || "", type: "SCOOTER_RENTAL",
        amount: -amount, balanceAfter, description, rentalDate: day, scheduledAt: due, createdAt: now});
      tx.set(db.collection("courierNotifications").doc(entryId), {
        courierId, type: "SCOOTER_RENTAL", title: "Списана аренда скутера",
        body: `${description}: −${amount.toFixed(2)} сомони. Баланс: ${balanceAfter.toFixed(2)} сомони.`,
        payload: {courierId, notificationId: entryId, transactionId: entryId, amount: String(amount),
          newBalance: String(balanceAfter), rentalDate: day},
        status: "PENDING", attempts: 0, createdAt: now,
      });
      return true;
    });
  }
  async function settle(courierId: string) {
    for (let i = 0; i < 31; i++) if (!await chargeOne(courierId)) return;
  }
  async function save(data: any, context: functions.https.CallableContext) {
    const adminId = await requireAdmin(context), courierId = idOf(data?.courierId);
    if (typeof data?.enabled !== "boolean" || !Number.isInteger(data?.revision) || data.revision < 0) {
      return fail("invalid-argument", "Укажите состояние аренды и версию настроек");
    }
    const enabled = data.enabled as boolean;
    const dailyAmount = enabled ? parseTopUpAmount(data?.dailyAmount) : 0;
    const debitTime = rentalTime(data?.debitTime);
    // Never discard a payment already due when changing the rate or disabling.
    await settle(courierId);
    const ref = db.collection("courierRentals").doc(courierId), userRef = db.collection("users").doc(courierId);
    await db.runTransaction(async tx => {
      const [config, courier] = await Promise.all([tx.get(ref), tx.get(userRef)]);
      if (!courier.exists || courier.get("role") !== "COURIER") return fail("not-found", "Курьер не найден");
      if ((config.get("revision") || 0) !== data.revision) return fail("aborted", "Аренду изменил другой администратор. Обновите настройки");
      const now = clock();
      if (config.get("enabled") === true && Number(config.get("nextDebitAt")) <= now) {
        return fail("failed-precondition", "Обрабатываются предыдущие списания. Повторите сохранение через минуту");
      }
      const unchanged = config.get("enabled") === enabled && (!enabled ||
        (config.get("dailyAmount") === dailyAmount && config.get("debitTime") === debitTime));
      if (unchanged) return;
      const nextDebitAt = enabled ? nextRentalDebit(now, debitTime, config.get("lastChargedDate") || "") : null;
      const revision = data.revision + 1;
      tx.set(ref, {enabled, dailyAmount, debitTime, nextDebitAt, revision, updatedAt: now, updatedBy: adminId}, {merge: true});
      tx.set(ref.collection("audit").doc(String(revision)), {enabled, dailyAmount, debitTime, nextDebitAt, revision, adminId, createdAt: now});
      tx.update(userRef, {rentalEnabled: enabled, rentalDailyAmount: dailyAmount, rentalDebitTime: debitTime,
        rentalNextDebitAt: nextDebitAt || 0});
    });
    return view(await ref.get());
  }
  async function chargeDue() {
    const due = await db.collection("courierRentals").where("nextDebitAt", "<=", clock()).orderBy("nextDebitAt").limit(200).get();
    const results = await Promise.allSettled(due.docs.map(doc => settle(doc.id)));
    const errors = results.filter(result => result.status === "rejected");
    if (errors.length) throw new Error(`Не удалось обработать аренду: ${errors.length} курьеров`);
    return due.size;
  }
  return {get, save, chargeOne, chargeDue, requireAdmin};
}
