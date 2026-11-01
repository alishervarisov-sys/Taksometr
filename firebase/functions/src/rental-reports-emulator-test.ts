import * as assert from "assert";
import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {createCourierRentalService, rentalDate} from "./courier-rental";
import {createRentalReportService, rentalReportPeriod} from "./rental-reports";
import {dayRange} from "./shift-service";

async function main() {
  const projectId = process.env.GCLOUD_PROJECT;
  assert.ok(projectId === "demo-zaki-rental-reports" && process.env.FIRESTORE_EMULATOR_HOST, "Isolated rental-report emulator only");
  admin.initializeApp({projectId});
  const db = admin.firestore(), rental = createCourierRentalService(db);
  const service = createRentalReportService(db, rental.requireAdmin);
  const context = (uid?: string) => ({auth: uid ? {uid, token: {}} : undefined}) as functions.https.CallableContext;
  const trusted = context("admin"), today = rentalDate(Date.now()), start = dayRange(today).start;
  const month = today.slice(0, 7) + "-01", monthStart = dayRange(month).start;
  const period = {startDay: today, endDay: today};
  for (const input of [["2026-02-30", today], [today, "2026-01-01"], ["2024-01-01", "2026-01-01"], [null, today]]) {
    assert.throws(() => rentalReportPeriod(input[0], input[1]));
  }
  await db.doc("courierReviewAdmins/admin").set({enabled: true});
  await db.doc("courierReviewAdmins/disabled").set({enabled: true});
  await db.doc("courierRentalAdmins/disabled").set({enabled: false});
  await db.doc("courierRentalAdmins/scoped").set({enabled: true, cityKeys: ["dushanbe"]});
  await db.doc("users/fake-admin").set({role: "ADMIN"});
  for (const uid of [undefined, "a", "fake-admin", "SUPER_ADMIN", "disabled", "scoped"]) {
    await assert.rejects(service.report({...period, adminId: "SUPER_ADMIN"}, context(uid)));
    await assert.rejects(service.overview({}, context(uid)));
  }
  const batch = db.batch();
  for (const [id, balance, blocked] of [["a", -20, false], ["b", 100, true], ["c", -99, false]] as const) {
    batch.set(db.doc(`users/${id}`), {role: "COURIER", name: `Курьер ${id}`, surname: "Фамилия", phone: "123", balance,
      isBlocked: blocked, passwordHash: "private-password", passportFrontUrl: "private-passport"});
  }
  batch.set(db.doc("courierRentals/a"), {enabled: true, dailyAmount: 30.25, debitTime: "20:00", nextDebitAt: start + 86400000});
  batch.set(db.doc("courierRentals/b"), {enabled: true, dailyAmount: 10.1, debitTime: "19:00"});
  batch.set(db.doc("courierRentals/c"), {enabled: false, dailyAmount: 99});
  batch.set(db.doc("courierRentals/ghost"), {enabled: true, dailyAmount: 999});
  const ledger = (id: string, courierId: string, amount: number, createdAt: number, rentalDay = today, type = "SCOOTER_RENTAL") => batch.set(db.doc(`transactions/${id}`), {
    type, courierId, courierName: `Курьер ${courierId}`, amount, createdAt, rentalDate: rentalDay, balanceAfter: -25.25,
    scheduledAt: createdAt - 1000, extraSecret: "private-ledger-field",
  });
  for (let i = 0; i < 55; i++) ledger(`rental_a_${String(i).padStart(3, "0")}`, "a", -0.25, start + 1000);
  ledger("rental_b_1", "b", -1.1, start + 2000);
  ledger("rental_b_2", "b", -2.2, start + 3000, rentalDate(start - 86400000)); // catch-up, report by debit time
  ledger("rental_before", "a", -5, start - 1);
  ledger("rental_month_before", "a", -100, monthStart - 1);
  ledger("rental_end", "a", -7, start + 86400000);
  ledger("top_up", "a", 1000, start + 2000, today, "TOP_UP");
  await batch.commit();
  const first = await service.report(period, trusted);
  assert.strictEqual(first.rows.length, 50);
  assert.strictEqual(first.count, 57);
  assert.strictEqual(first.total, 17.05, "Totals include the complete filtered period, not the first page");
  assert.ok(first.nextCursor && first.readTime);
  assert.ok(!JSON.stringify(first).includes("private-"), "Project only reporting fields");
  assert.strictEqual(first.rows[0].rentalDate, rentalDate(start - 86400000), "Catch-up retains the actual rental day");
  await db.doc("transactions/rental_new").set({type: "SCOOTER_RENTAL", courierId: "a", courierName: "Курьер a", amount: -0.5,
    createdAt: start + 4000, rentalDate: today, balanceAfter: -20});
  const second = await service.report({...period, afterId: first.nextCursor, readTime: first.readTime}, trusted);
  assert.strictEqual(second.rows.length, 7);
  assert.strictEqual(second.count, 57, "A fixed read timestamp excludes concurrent new entries");
  assert.strictEqual(second.total, 17.05);
  assert.strictEqual(new Set([...first.rows, ...second.rows].map(row => row.id)).size, 57, "Tied timestamps paginate without duplicates or omissions");
  assert.strictEqual(second.nextCursor, null);
  const fresh = await service.report(period, trusted);
  assert.strictEqual(fresh.count, 58); assert.strictEqual(fresh.total, 17.55);
  const filtered = await service.report({...period, courierId: "a"}, trusted);
  assert.strictEqual(filtered.count, 56); assert.strictEqual(filtered.total, 14.25);
  assert.ok(filtered.rows.every(row => row.courierId === "a"));
  await assert.rejects(service.report({...period, courierId: "a", afterId: "rental_b_1", readTime: fresh.readTime}, trusted));
  await assert.rejects(service.report({...period, afterId: fresh.nextCursor}, trusted));
  await assert.rejects(service.report({...period, readTime: "2020-01-01T00:00:00Z"}, trusted));
  const empty = await service.report({...period, courierId: "c"}, trusted);
  assert.strictEqual(empty.total, 0); assert.strictEqual(empty.count, 0); assert.deepStrictEqual(empty.rows, []);
  const overview = await service.overview({includeCouriers: true}, trusted);
  assert.strictEqual(overview.activeCount, 2, "Include blocked renters, exclude missing couriers and disabled leases");
  assert.strictEqual(overview.dailyRate, 40.35);
  assert.strictEqual(overview.negativeBalanceCount, 1, "General negative balance is counted only for active renters");
  assert.strictEqual(overview.todayTotal, 17.55);
  assert.strictEqual(overview.monthTotal, monthStart < start ? 22.55 : 17.55);
  assert.strictEqual(overview.couriers?.length, 3);
  assert.ok(!JSON.stringify(overview).includes("private-"));
  assert.strictEqual((await service.overview({}, trusted)).couriers, undefined);
  assert.strictEqual((await db.doc("users/a").get()).get("balance"), -20, "Reporting never alters balances");
  console.log("Rental report emulator passed: authorization, full-range sums, cents, pagination/ties/snapshot, filters, Dushanbe boundaries, catch-up dates, directory privacy and read-only overview.");
  await admin.app().delete();
}
main().catch(error => {console.error(error); process.exitCode = 1;});
