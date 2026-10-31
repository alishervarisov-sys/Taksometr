import * as assert from "assert";
import {courierLanguage, localizedCourierNotification} from "./courier-localization";

const original = {title: "Списана аренда скутера", body: "Исходный текст"};
const payload = {amount: "30.25", newBalance: "-25.25", rentalDate: "2026-10-31"};
for (const language of ["tg", "en"]) {
  const result = localizedCourierNotification("SCOOTER_RENTAL", payload, original, language);
  assert.ok(result.body.includes("30.25") && result.body.includes("-25.25") && result.body.includes("2026-10-31"));
  assert.ok(!result.title.includes("Списана"));
}
assert.deepStrictEqual(localizedCourierNotification("SCOOTER_RENTAL", payload, original, "ru"), original);
assert.deepStrictEqual(localizedCourierNotification("SCOOTER_RENTAL", payload, original, "bad"), original);
assert.strictEqual(courierLanguage(undefined), "ru");
for (const bad of ["NaN", "Infinity", undefined, ""]) {
  assert.strictEqual(localizedCourierNotification("SCOOTER_RENTAL", {...payload, amount: bad}, original, "en").body, original.body);
}
const note = {title: "Диспетчер ответил", body: "Позвоните Алишеру: адрес Рудаки 50"};
assert.deepStrictEqual(localizedCourierNotification("DISPATCHER_REPLY", {}, note, "en"), note);
const transfer = localizedCourierNotification("BALANCE_TRANSFER_RECEIVED", {amount: "10", newBalance: "20", senderName: "Алишер 50%"}, original, "en");
assert.ok(transfer.body.includes("Алишер 50%") && transfer.body.includes("10.00 TJS"));
assert.ok(localizedCourierNotification("BALANCE_TOP_UP", {newBalance: 20, amount: 5, paymentStatus: "DEBT"}, original, "en").body.includes("debt"));
assert.ok(localizedCourierNotification("LOW_BALANCE", {newBalance: -2}, original, "tg").body.includes("сомонӣ"));
assert.ok(localizedCourierNotification("COMMISSION_TIER_REACHED", {threshold: 10, percent: 5}, original, "en").body.includes("5%"));
console.log("Courier localization passed: three languages, unchanged Russian/custom text, invalid amounts, negative balances, names, top-ups and commission tiers.");
