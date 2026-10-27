import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {dayRange} from "./shift-service";

const DAY = 86400000;
export type ScheduleCell = {startMinute: number; endMinute: number} | null;
export type ScheduleRow = {courierId: string; name: string; city: string; days: ScheduleCell[]};
const invalid = (message: string): never => { throw new functions.https.HttpsError("invalid-argument", message); };

export function scheduleWeek(value: unknown): string {
  const {start} = dayRange(value);
  if (new Date(start + 5 * 3600000).getUTCDay() !== 1) return invalid("Неделя должна начинаться с понедельника");
  return value as string;
}

export function scheduleDays(value: unknown): ScheduleCell[] {
  if (!Array.isArray(value) || value.length !== 7) return invalid("Укажите семь дней недели");
  return value.map(cell => {
    if (cell === null) return null;
    if (!cell || !Number.isInteger(cell.startMinute) || !Number.isInteger(cell.endMinute) ||
      cell.startMinute < 0 || cell.startMinute >= 1440 || cell.endMinute < 0 || cell.endMinute >= 1440 || cell.startMinute === cell.endMinute) {
      return invalid("Укажите время начала и окончания смены; одинаковые часы недопустимы");
    }
    return {startMinute: cell.startMinute, endMinute: cell.endMinute};
  });
}

// Night shifts belong to their starting day. Reject overlap with the next day.
export function validateScheduleOverlap(days: ScheduleCell[]) {
  for (let i = 0; i < days.length - 1; i++) {
    const cell = days[i], next = days[i + 1];
    if (cell && next && cell.endMinute < cell.startMinute && cell.endMinute > next.startMinute) {
      return invalid("Ночная смена пересекается со следующей сменой");
    }
  }
}

export function createCourierScheduleService(db: admin.firestore.Firestore) {
  async function requireAdmin(context: functions.https.CallableContext) {
    const uid = context.auth?.uid;
    if (!uid) throw new functions.https.HttpsError("unauthenticated", "Войдите в подтверждённую учётную запись администратора");
    const [explicit, reviewer] = await Promise.all([
      db.collection("courierScheduleAdmins").doc(uid).get(), db.collection("courierReviewAdmins").doc(uid).get(),
    ]);
    const grant = explicit.exists ? explicit : reviewer;
    if (grant.get("enabled") !== true || (Array.isArray(grant.get("cityKeys")) && grant.get("cityKeys").length)) {
      throw new functions.https.HttpsError("permission-denied", "Нет доступа к общему графику. Нужна подтверждённая учётная запись администратора всех городов");
    }
    return uid;
  }
  function eligible(doc: admin.firestore.DocumentSnapshot) {
    return doc.exists && doc.get("role") === "COURIER" && doc.get("isBlocked") !== true &&
      (doc.get("selfRegistered") !== true || doc.get("onboardingStatus") === "APPROVED");
  }
  function directoryRow(doc: admin.firestore.DocumentSnapshot) {
    return {courierId: doc.id, name: [doc.get("name"), doc.get("surname")].filter(Boolean).join(" ").slice(0, 160) || "Курьер", city: String(doc.get("city") || "").slice(0, 120)};
  }
  async function getWeek(data: any, context: functions.https.CallableContext) {
    await requireAdmin(context);
    const weekStart = scheduleWeek(data?.weekStart);
    const [week, users] = await Promise.all([
      db.collection("courierSchedules").doc(weekStart).get(),
      db.collection("users").where("role", "==", "COURIER").select("role", "isBlocked", "selfRegistered", "onboardingStatus", "name", "surname", "city").get(),
    ]);
    const couriers = users.docs.filter(eligible).map(directoryRow).sort((a, b) => a.name.localeCompare(b.name, "ru"));
    // Missing weeks open as drafts from the most recent earlier published week.
    // Reads never publish assignments or overwrite an existing (even empty) week.
    let source = week;
    if (!week.exists) {
      const earlier = await db.collection("courierSchedules")
        .where("weekStart", "<", weekStart)
        .orderBy("weekStart", "desc").limit(1).get();
      source = earlier.docs[0] || week;
    }
    const copiedFromWeek = !week.exists && source.exists ? source.id : null;
    const sourceRows: ScheduleRow[] = source.get("rows") || [];
    const directory = new Map(couriers.map(row => [row.courierId, row]));
    const rows = copiedFromWeek ? sourceRows.filter(row => directory.has(row.courierId))
      .map(row => ({...directory.get(row.courierId)!, days: row.days})) : sourceRows;
    return {weekStart, revision: week.get("revision") || 0, rows, couriers, copiedFromWeek};
  }
  async function saveWeek(data: any, context: functions.https.CallableContext) {
    const uid = await requireAdmin(context);
    const weekStart = scheduleWeek(data?.weekStart);
    if (!Number.isInteger(data?.revision) || data.revision < 0) return invalid("Некорректная версия графика");
    if (!Array.isArray(data?.rows) || data.rows.length > 500) return invalid("Можно назначить не более 500 курьеров на одну неделю");
    const ids = new Set<string>();
    const drafts: Array<{courierId: string; days: ScheduleCell[]}> = data.rows.map((row: any) => {
      if (typeof row?.courierId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(row.courierId) || ids.has(row.courierId)) return invalid("Некорректный или повторяющийся курьер");
      ids.add(row.courierId);
      const days = scheduleDays(row.days);
      validateScheduleOverlap(days);
      return {courierId: row.courierId, days};
    });
    const ref = db.collection("courierSchedules").doc(weekStart);
    const start = dayRange(weekStart).start;
    const dayKey = (offset: number) => new Date(start + offset * DAY + 5 * 3600000).toISOString().slice(0, 10);
    return db.runTransaction(async tx => {
      const [week, previous, next] = await Promise.all([tx.get(ref),
        tx.get(db.collection("courierSchedules").doc(dayKey(-7))), tx.get(db.collection("courierSchedules").doc(dayKey(7)))]);
      if ((week.get("revision") || 0) !== data.revision) throw new functions.https.HttpsError("aborted", "График изменил другой администратор. Обновите неделю и повторите изменения");
      const users = drafts.length ? await tx.getAll(...drafts.map(row => db.collection("users").doc(row.courierId))) : [];
      const rows: ScheduleRow[] = drafts.map((row, i) => {
        if (!eligible(users[i])) return invalid("Один из выбранных курьеров заблокирован или больше недоступен. Удалите его из графика");
        const prev = (previous.get("rows") || []).find((r: ScheduleRow) => r.courierId === row.courierId);
        const following = (next.get("rows") || []).find((r: ScheduleRow) => r.courierId === row.courierId);
        validateScheduleOverlap([prev?.days?.[6] || null, ...row.days, following?.days?.[0] || null]);
        return {...directoryRow(users[i]), days: row.days};
      }).sort((a, b) => a.name.localeCompare(b.name, "ru"));
      // No phone numbers, balances, credentials or private administrator details in this document.
      const result = {weekStart, timezone: "Asia/Dushanbe", revision: data.revision + 1, rows, updatedAt: Date.now()};
      tx.set(ref, result);
      tx.set(ref.collection("audit").doc(), {adminUid: uid, revision: result.revision, updatedAt: result.updatedAt});
      return result;
    });
  }
  return {getWeek, saveWeek};
}
