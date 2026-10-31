import * as admin from "firebase-admin";
import * as functions from "firebase-functions";

export type CourierLanguage = "ru" | "tg" | "en";
export function courierLanguage(value: unknown): CourierLanguage {
  return value === "tg" || value === "en" ? value : "ru";
}
const pick = (language: CourierLanguage, ru: string, tg: string, en: string) => ({ru, tg, en})[language];
const amount = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
export function localizedCourierNotification(type: string, payload: Record<string, unknown>,
  original: {title: string; body: string}, selectedLanguage: unknown) {
  const language = courierLanguage(selectedLanguage);
  if (language === "ru") return original; // Preserve existing Russian text and admin wording.
  const money = (number: number) => `${number.toFixed(2)} ${language === "tg" ? "сомонӣ" : "TJS"}`;
  const value = amount(payload.amount), balance = amount(payload.newBalance);
  const result = {...original};
  switch (type) {
  case "SCOOTER_RENTAL": {
    result.title = pick(language, original.title, "Пардохти иҷораи скутер", "Scooter rental deducted");
    const day = typeof payload.rentalDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.rentalDate) ? payload.rentalDate : null;
    if (value !== null && balance !== null && day) result.body = pick(language, original.body,
      `Иҷораи скутер барои ${day}: −${money(value)}. Тавозун: ${money(balance)}.`,
      `Scooter rental for ${day}: −${money(value)}. Balance: ${money(balance)}.`);
    break;
  }
  case "LOW_BALANCE":
    result.title = pick(language, original.title, "Маблағи тавозун кам аст", "Balance is running low");
    if (balance !== null) result.body = pick(language, original.body,
      `Дар тавозун ${money(balance)}. Тавозунро пур кунед.`, `Your balance is ${money(balance)}. Top up your balance.`);
    break;
  case "BALANCE_RECOVERED":
    result.title = pick(language, original.title, "Тавозун нав шуд", "Balance updated");
    result.body = pick(language, original.body, "Огоҳии кам будани маблағ бардошта шуд.", "The low-balance warning has been cleared.");
    break;
  case "BALANCE_TOP_UP":
    result.title = pick(language, original.title, "Тавозун пур шуд", "Balance topped up");
    if (balance !== null) result.body = pick(language, original.body,
      `${value !== null ? `+${money(value)}. ` : ""}Тавозун: ${money(balance)}.`,
      `${value !== null ? `+${money(value)}. ` : ""}Balance: ${money(balance)}.`);
    if (payload.paymentStatus === "DEBT") result.body += pick(language, "", " Ба қарз ҳисоб карда шуд.", " Credited as debt.");
    break;
  case "BALANCE_DEDUCTION":
    result.title = pick(language, original.title, "Маблағ гирифта шуд", "Balance debited");
    if (value !== null && balance !== null) result.body = pick(language, original.body,
      `−${money(value)}. Тавозун: ${money(balance)}.`, `−${money(value)}. Balance: ${money(balance)}.`);
    break;
  case "TOP_UP_REJECTED":
    result.title = pick(language, original.title, "Дархости пуркунии тавозун рад шуд", "Top-up request rejected");
    result.body = pick(language, original.body, "Ба маъмур муроҷиат кунед ё дархости нав фиристед.", "Contact the administrator or send a new request.");
    break;
  case "BALANCE_TRANSFER_RECEIVED":
    result.title = pick(language, original.title, "Маблағи интиқолшуда гирифта шуд", "Balance transfer received");
    if (value !== null && balance !== null && typeof payload.senderName === "string") result.body = pick(language, original.body,
      `${payload.senderName} ба шумо ${money(value)} фиристод. Тавозун: ${money(balance)}.`,
      `${payload.senderName} sent you ${money(value)}. Balance: ${money(balance)}.`);
    break;
  case "COMMISSION_TIER_REACHED": {
    result.title = pick(language, original.title, "Комиссия кам шуд!", "Commission reduced!");
    const threshold = amount(payload.threshold), percent = amount(payload.percent);
    if (threshold !== null && percent !== null) result.body = pick(language, original.body,
      `Табрик! Шумо имрӯз ${threshold} расониданро анҷом додед. Комиссияи шумо то ${percent}% кам шуд!`,
      `Congratulations! You completed ${threshold} deliveries today. Your commission is now ${percent}%!`);
    break;
  }
  // Free-form dispatcher messages/addresses remain verbatim. Only system titles are translated.
  case "ADMIN_DELIVERY_CANCELLED": result.title = pick(language, original.title, "Фармоиш аз ҷониби маъмур бекор шуд", "Order cancelled by administrator"); break;
  case "ADMIN_ORDER_UPDATED": result.title = pick(language, original.title, "Фармоиш тағйир ёфт", "Order updated"); break;
  case "ADMIN_MARKETPLACE_ORDER":
  case "SMART_DISPATCH_OFFER": result.title = pick(language, original.title, "Фармоиши нав", "New order"); break;
  }
  return result;
}

export function createCourierLanguageService(db: admin.firestore.Firestore) {
  return async (data: any, context: functions.https.CallableContext) => {
    const uid = context.auth?.uid;
    if (!uid) throw new functions.https.HttpsError("unauthenticated", "Sign in to your courier account");
    const language = data?.language;
    if (!["ru", "tg", "en"].includes(language)) throw new functions.https.HttpsError("invalid-argument", "Unsupported language");
    await db.runTransaction(async tx => {
      const ref = db.collection("users").doc(uid), user = await tx.get(ref);
      if (!user.exists || user.get("role") !== "COURIER" || user.get("isBlocked") === true) {
        throw new functions.https.HttpsError("permission-denied", "Courier account unavailable");
      }
      tx.update(ref, {preferredLanguage: language});
    });
    return {language};
  };
}
