import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {chatCityKey} from "./chat-city";

export type ChatAdmin = {id: string; name: string; cityKeys: string[]};
export const chatAdminInCity = (actor: ChatAdmin, city: string) => !actor.cityKeys.length || actor.cityKeys.includes(chatCityKey(city));
// Private grants only: public users.role and caller-supplied adminId are not credentials.
export async function findChatAdmin(db: admin.firestore.Firestore, uid: string): Promise<ChatAdmin | null> {
  const [grant, reviewer] = await Promise.all([db.doc(`courierChatAdmins/${uid}`).get(), db.doc(`courierReviewAdmins/${uid}`).get()]);
  const row = grant.exists ? grant : reviewer;
  if (row.get("enabled") !== true) return null;
  return {id: uid, name: String(row.get("name") || "Администратор ZaKi").slice(0, 80),
    cityKeys: Array.isArray(row.get("cityKeys")) ? row.get("cityKeys").map(chatCityKey) : []};
}
export async function requireChatAdmin(db: admin.firestore.Firestore, uid?: string) {
  const actor = uid ? await findChatAdmin(db, uid) : null;
  if (!actor) throw new functions.https.HttpsError("permission-denied", "Войдите в подтверждённую учётную запись администратора");
  return actor;
}
export async function listChatAdmins(db: admin.firestore.Firestore, city: string) {
  const [grants, reviewers] = await Promise.all([db.collection("courierChatAdmins").get(), db.collection("courierReviewAdmins").get()]);
  const rows = new Map(reviewers.docs.map(doc => [doc.id, doc]));
  grants.docs.forEach(doc => rows.set(doc.id, doc));
  return [...rows.values()].filter(doc => doc.get("enabled") === true).map(doc => ({id: doc.id,
    name: String(doc.get("name") || "Администратор ZaKi").slice(0, 80),
    cityKeys: Array.isArray(doc.get("cityKeys")) ? doc.get("cityKeys").map(chatCityKey) : []})).filter(actor => chatAdminInCity(actor, city));
}
