/** Read-only by default. Production writes require --apply and an explicit project. */
import * as admin from "firebase-admin";
import {courierPhone} from "./courier-onboarding";
import {createHash} from "crypto";

export async function setupOnboarding(db: admin.firestore.Firestore, reviewerUid: string, apply: boolean,
  verifyReviewer: (uid: string) => Promise<unknown> = uid => admin.auth().getUser(uid)) {
  const config = db.doc("courierAuthConfig/runtime");
  const runtime = await config.get();
  if (runtime.get("enabled") === true || runtime.get("initialized") === true) throw new Error("SMS setup was already completed. Use the protected phone-binding workflow; never rebuild active bindings.");
  const users = await db.collection("users").where("role", "==", "COURIER").get();
  const bindings = new Map<string, string[]>();
  let invalid = 0;
  for (const user of users.docs) {
    try {
      const phone = courierPhone(user.get("phone"));
      bindings.set(phone, [...(bindings.get(phone) || []), user.id]);
    } catch { invalid++; }
  }
  const conflicts = [...bindings.values()].filter(ids => ids.length > 1).length;
  console.log(JSON.stringify({apply, couriers: users.size, uniquePhones: bindings.size - conflicts, duplicatePhones: conflicts, invalidPhones: invalid}));
  if (!apply) return;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(reviewerUid)) throw new Error("--reviewer-uid must identify an existing Firebase Authentication user");
  if (users.docs.some(user => user.id === reviewerUid)) throw new Error("Reviewer Firebase UID must not be a courier document ID");
  await verifyReviewer(reviewerUid);
  if (!(await db.collection("courierAuthAccounts").limit(1).get()).empty) throw new Error("Verified courier sessions already exist. Never rebuild an active index.");
  const snapshotHash = createHash("sha256").update(JSON.stringify([...bindings].map(([phone, ids]) => [phone, [...ids].sort()]).sort()) + reviewerUid).digest("hex");
  const existing = await db.collection("courierPhoneAccounts").get();
  // An interrupted, still-disabled setup can resume only the exact same audited
  // snapshot. Established applicants/bindings are never overwritten or removed.
  if (!existing.empty && runtime.get("setupHash") !== snapshotHash) throw new Error("Phone index already exists or the audited snapshot changed. Inspect it manually; never reset active accounts.");
  const remaining = new Map(bindings);
  for (const doc of existing.docs) {
    const phone = `+${doc.id}`, ids = bindings.get(phone);
    if (!ids || doc.get("source") !== "legacy-snapshot" ||
        (ids.length === 1 ? doc.get("uid") !== ids[0] || doc.get("conflict") !== false :
          doc.get("conflict") !== true || JSON.stringify([...(doc.get("courierIds") || [])].sort()) !== JSON.stringify([...ids].sort()))) {
      throw new Error("Existing bindings do not match the original disabled setup. Inspect them manually.");
    }
    remaining.delete(phone);
  }
  await config.set({enabled: false, setupHash: snapshotHash}, {merge: true});
  let batch = db.batch(), count = 0;
  for (const [phone, ids] of remaining) {
    batch.create(db.doc(`courierPhoneAccounts/${phone.slice(1)}`), ids.length === 1 ? {uid: ids[0], conflict: false, source: "legacy-snapshot"} : {conflict: true, courierIds: ids, source: "legacy-snapshot"});
    if (++count % 400 === 0) { await batch.commit(); batch = db.batch(); }
  }
  if (count % 400) await batch.commit();
  await db.doc(`courierReviewAdmins/${reviewerUid}`).set({enabled: true, createdAt: Date.now()});
  // Enable last; an interrupted setup can never open registration on a partial index.
  await config.set({enabled: true, initialized: true, smsDailyLimit: 200, legacySnapshotAt: Date.now(), setupHash: snapshotHash});
}

async function main() {
  const args = process.argv.slice(2);
  const value = (flag: string) => args[args.indexOf(flag) + 1] || "";
  const projectId = args.includes("--project") ? value("--project") : "";
  if (!projectId || !/^[a-z0-9-]+$/.test(projectId)) throw new Error("Supply --project explicitly");
  admin.initializeApp({projectId});
  try { await setupOnboarding(admin.firestore(), args.includes("--reviewer-uid") ? value("--reviewer-uid") : "", args.includes("--apply")); }
  finally { await admin.app().delete(); }
}
if (require.main === module) main().catch(error => {console.error(error.message); process.exitCode = 1;});
