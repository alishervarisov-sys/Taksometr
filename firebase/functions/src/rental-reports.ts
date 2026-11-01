import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {dayRange} from "./shift-service";
import {rentalDate} from "./courier-rental";

const invalid = (message: string): never => { throw new functions.https.HttpsError("invalid-argument", message); };
const validId = (value: unknown): string => typeof value === "string" && /^[A-Za-z0-9_-]{1,180}$/.test(value)
  ? value : invalid("Некорректный идентификатор");
export function rentalReportPeriod(startDay: unknown, endDay: unknown) {
  const start = dayRange(startDay).start, end = dayRange(endDay).end;
  if (end <= start || end - start > 366 * 86400000) return invalid("Выберите период не длиннее 366 дней");
  return {start, end};
}
type Fields = Record<string, {stringValue?: string; integerValue?: string; doubleValue?: number; nullValue?: unknown}>;
const numberOf = (fields: Fields, key: string) => Number(fields[key]?.integerValue ?? fields[key]?.doubleValue ?? NaN);
const textOf = (fields: Fields, key: string) => fields[key]?.stringValue || "";

/** REST aggregation keeps the existing Admin SDK 11 intact (it lacks sum()).
 * Official API: firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runAggregationQuery
 * Only server credentials are used; every caller is authorized before any query.
 */
export function createRentalReportService(db: admin.firestore.Firestore,
  requireAdmin: (context: functions.https.CallableContext) => Promise<string>, clock = () => Date.now()) {
  const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || admin.app().options.projectId;
  const parent = `projects/${projectId}/databases/(default)/documents`;
  async function rest(method: string, body: unknown): Promise<any[]> {
    const emulator = process.env.FIRESTORE_EMULATOR_HOST;
    const token = emulator ? "owner" : (await (admin.app().options.credential || admin.credential.applicationDefault()).getAccessToken()).access_token;
    const response = await fetch(`${emulator ? `http://${emulator}` : "https://firestore.googleapis.com"}/v1/${parent}:${method}`, {
      method: "POST", headers: {Authorization: `Bearer ${token}`, "Content-Type": "application/json"},
      body: JSON.stringify(body), signal: AbortSignal.timeout(55000),
    });
    const value = await response.json() as any;
    if (!response.ok) {
      console.error("Rental report query failed", response.status, value.error?.status, String(value.error?.message || "").slice(0, 600));
      throw new functions.https.HttpsError("unavailable", "Не удалось загрузить отчёт аренды. Повторите запрос немного позже");
    }
    return Array.isArray(value) ? value : [value];
  }
  function snapshot(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || Date.parse(value) > clock() + 5000 ||
        Date.parse(value) < clock() - 3500000) return invalid("Отчёт устарел. Нажмите «Показать», чтобы обновить данные");
    return value;
  }
  function filter(start: number, end: number, courierId = "") {
    const field = (name: string, op: string, value: unknown) => ({fieldFilter: {field: {fieldPath: name}, op, value}});
    return {compositeFilter: {op: "AND", filters: [
      field("type", "EQUAL", {stringValue: "SCOOTER_RENTAL"}),
      field("createdAt", "GREATER_THAN_OR_EQUAL", {integerValue: String(start)}),
      field("createdAt", "LESS_THAN", {integerValue: String(end)}),
      ...(courierId ? [field("courierId", "EQUAL", {stringValue: courierId})] : []),
    ]}};
  }
  async function aggregate(start: number, end: number, courierId = "", readTime?: string) {
    const frames = await rest("runAggregationQuery", {structuredAggregationQuery: {
      structuredQuery: {from: [{collectionId: "transactions"}], where: filter(start, end, courierId)},
      aggregations: [{alias: "debits", count: {}}, {alias: "amount", sum: {field: {fieldPath: "amount"}}}],
    }, ...(readTime ? {readTime} : {})});
    const result = frames.find(frame => frame.result)?.result?.aggregateFields as Fields | undefined;
    const timestamp = frames.find(frame => frame.readTime)?.readTime as string | undefined;
    if (!result || !timestamp) throw new functions.https.HttpsError("internal", "Отчёт не получил итоговые суммы");
    const count = numberOf(result, "debits"), amount = numberOf(result, "amount");
    if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(amount) || amount > 0) {
      throw new functions.https.HttpsError("failed-precondition", "Проверьте данные операций аренды");
    }
    return {count, total: Math.round(-amount * 100) / 100 || 0, readTime: timestamp};
  }
  async function report(data: any, context: functions.https.CallableContext) {
    await requireAdmin(context);
    const {start, end} = rentalReportPeriod(data?.startDay, data?.endDay);
    const courierId = data?.courierId ? validId(data.courierId) : "";
    const readTime = snapshot(data?.readTime);
    if (data?.afterId && !readTime) return invalid("Обновите отчёт перед загрузкой следующей страницы");
    let cursor: {createdAt: number; id: string} | undefined;
    if (data?.afterId) {
      const doc = await db.collection("transactions").doc(validId(data.afterId)).get();
      const createdAt = Number(doc.get("createdAt"));
      if (!doc.exists || doc.get("type") !== "SCOOTER_RENTAL" || createdAt < start || createdAt >= end ||
          (courierId && doc.get("courierId") !== courierId)) return invalid("Некорректная страница отчёта");
      cursor = {createdAt, id: doc.id};
    }
    const totals = await aggregate(start, end, courierId, readTime);
    const frames = await rest("runQuery", {readTime: totals.readTime, structuredQuery: {
      from: [{collectionId: "transactions"}], where: filter(start, end, courierId),
      select: {fields: ["courierId", "courierName", "amount", "balanceAfter", "rentalDate", "createdAt", "scheduledAt"].map(fieldPath => ({fieldPath}))},
      orderBy: [{field: {fieldPath: "createdAt"}, direction: "DESCENDING"}, {field: {fieldPath: "__name__"}, direction: "DESCENDING"}],
      limit: 51,
      ...(cursor ? {startAt: {values: [{integerValue: String(cursor.createdAt)}, {referenceValue: `${parent}/transactions/${cursor.id}`}], before: false}} : {}),
    }});
    const all = frames.filter(frame => frame.document).map(frame => {
      const doc = frame.document, fields = doc.fields as Fields;
      const balance = numberOf(fields, "balanceAfter"), amount = numberOf(fields, "amount");
      if (!Number.isFinite(amount) || amount >= 0) throw new functions.https.HttpsError("failed-precondition", "Некорректное списание аренды");
      return {id: String(doc.name).split("/").pop()!, courierId: textOf(fields, "courierId"), courierName: textOf(fields, "courierName"),
        amount: Math.round(-amount * 100) / 100, balanceAfter: Number.isFinite(balance) ? balance : null,
        rentalDate: textOf(fields, "rentalDate"), createdAt: numberOf(fields, "createdAt"), scheduledAt: numberOf(fields, "scheduledAt") || null};
    });
    const rows = all.slice(0, 50);
    return {rows, total: totals.total, count: totals.count, readTime: totals.readTime,
      nextCursor: all.length > 50 ? rows[rows.length - 1].id : null,
      startDay: data.startDay, endDay: data.endDay, courierId, timezone: "Asia/Dushanbe"};
  }
  async function overview(data: any, context: functions.https.CallableContext) {
    await requireAdmin(context);
    const today = rentalDate(clock()), month = today.slice(0, 7) + "-01";
    const [users, rentals, todayTotals] = await Promise.all([
      db.collection("users").where("role", "==", "COURIER")
        .select("name", "surname", "phone", "city", "balance", "isBlocked").get(),
      db.collection("courierRentals").where("enabled", "==", true).get(),
      aggregate(dayRange(today).start, dayRange(today).end),
    ]);
    const monthTotals = await aggregate(dayRange(month).start, dayRange(today).end, "", todayTotals.readTime);
    const configs = new Map(rentals.docs.map(doc => [doc.id, doc.data()]));
    let activeCount = 0, dailyCents = 0, negativeBalanceCount = 0;
    const couriers = users.docs.map(doc => {
      const config = configs.get(doc.id), balance = Number(doc.get("balance") || 0);
      if (config) {
        activeCount++; dailyCents += Math.round(Number(config.dailyAmount || 0) * 100);
        if (balance < 0) negativeBalanceCount++;
      }
      return {id: doc.id, name: doc.get("name") || "", surname: doc.get("surname") || "", phone: doc.get("phone") || "",
        city: doc.get("city") || "", balance, isBlocked: doc.get("isBlocked") === true,
        rentalEnabled: !!config, dailyAmount: config?.dailyAmount || 0, debitTime: config?.debitTime || "",
        nextDebitAt: config?.nextDebitAt || 0};
    }).sort((a, b) => `${a.name} ${a.surname}`.localeCompare(`${b.name} ${b.surname}`, "ru"));
    return {activeCount, dailyRate: dailyCents / 100, negativeBalanceCount,
      todayTotal: todayTotals.total, todayCount: todayTotals.count, monthTotal: monthTotals.total,
      today, readTime: todayTotals.readTime, timezone: "Asia/Dushanbe",
      ...(data?.includeCouriers === true ? {couriers} : {})};
  }
  return {report, overview};
}
