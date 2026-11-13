import * as admin from "firebase-admin";
import * as functions from "firebase-functions";
import {createHash, randomBytes, randomInt, randomUUID, timingSafeEqual} from "crypto";
import {parseConfirmationPhoto} from "./delivery-confirmation";
import {isActiveOrderLimit} from "./courier-capacity";

type Context = functions.https.CallableContext;
type Dependencies = {
  sendSms: (phone: string, text: string) => Promise<boolean>;
  createToken: (uid: string) => Promise<string>;
  now?: () => number;
};
export const PHOTO_KINDS = ["passportFront", "passportBack", "scooter"] as const;
const CODE_TTL = 5 * 60_000;
const HOUR = 3600_000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const fail = (code: functions.https.FunctionsErrorCode, message: string): never => {
  throw new functions.https.HttpsError(code, message);
};

export function courierPhone(value: unknown): string {
  if (typeof value !== "string" || !/^[+\d\s()-]{9,25}$/.test(value)) return fail("invalid-argument", "Введите номер телефона Таджикистана");
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 12 && digits.startsWith("992")) digits = digits.slice(3);
  if (digits.length === 10 && digits.startsWith("0")) digits = digits.slice(1);
  if (!/^\d{9}$/.test(digits)) return fail("invalid-argument", "Введите номер в формате +992 и 9 цифр");
  return `+992${digits}`;
}

export function applicationFields(data: any, now = Date.now()) {
  const text = (key: string, max: number) => {
    const value = typeof data?.[key] === "string" ? data[key].trim() : "";
    if (!value || value.length > max || /[\u0000-\u001f]/.test(value)) return fail("invalid-argument", "Заполните имя, фамилию и город / район");
    return value;
  };
  const birthYear = String(data?.birthYear || "");
  const year = new Date(now + 5 * HOUR).getUTCFullYear();
  if (!/^\d{4}$/.test(birthYear) || Number(birthYear) < 1900 || Number(birthYear) > year) {
    return fail("invalid-argument", "Укажите корректный год рождения");
  }
  return {name: text("name", 80), surname: text("surname", 80), city: text("city", 120), birthYear};
}

export function createCourierOnboarding(db: admin.firestore.Firestore, deps: Dependencies) {
  const now = deps.now || Date.now;
  const configRef = db.doc("courierAuthConfig/runtime");
  const accountRef = (uid: string) => db.doc(`courierAuthAccounts/${uid}`);
  const appRef = (uid: string) => db.doc(`courierApplications/${uid}`);
  const phoneRef = (phone: string) => db.doc(`courierPhoneAccounts/${phone.slice(1)}`);
  async function enabled() {
    const config = await configRef.get();
    if (config.get("enabled") !== true) fail("failed-precondition", "Вход по SMS пока не включён. Используйте логин и пароль");
    return config.data()!;
  }
  function uid(context: Context) {
    if (!context.auth?.uid) return fail("unauthenticated", "Подтвердите номер телефона заново");
    return context.auth.uid;
  }
  async function reviewer(context: Context) {
    const id = uid(context);
    // A browser adminId, a role on the public users document and custom claims
    // alone cannot authorize access to passports. Only this private allowlist can.
    const record = await db.doc(`courierReviewAdmins/${id}`).get();
    if (record.get("enabled") !== true) fail("permission-denied", "Нет доступа к проверке заявок");
    return id;
  }
  async function account(context: Context) {
    const id = uid(context);
    const record = await accountRef(id).get();
    if (!record.exists || record.get("disabled") === true) return fail("permission-denied", "Вход недоступен");
    return {id, ...record.data()} as {id: string; phone: string; kind: string};
  }
  // Rate counters live in private documents and are incremented transactionally.
  function nextLimit(row: admin.firestore.DocumentSnapshot, at: number, limit: number) {
    const sameWindow = Number(row.get("windowEnd") || 0) > at;
    const count = sameWindow ? Number(row.get("count") || 0) : 0;
    if (count >= limit) fail("resource-exhausted", "Слишком много попыток. Повторите позже");
    return {count: count + 1, windowEnd: sameWindow ? row.get("windowEnd") : at + HOUR, expireAt: admin.firestore.Timestamp.fromMillis(at + 2 * HOUR)};
  }
  async function ipLimit(context: Context, kind: string, limit: number) {
    // req.ip is provided by the runtime. Never trust a caller-supplied forwarded header.
    const key = digest(context.rawRequest?.ip || "unknown");
    const ref = db.doc(`courierOtpLimits/${kind}-${key}`);
    await db.runTransaction(async tx => { const row = await tx.get(ref); tx.set(ref, nextLimit(row, now(), limit)); });
  }
  async function requestCode(data: any, context: Context) {
    const config = await enabled();
    const phone = courierPhone(data?.phone);
    await ipLimit(context, "send", 10);
    const ref = db.doc(`courierOtpChallenges/${phone.slice(1)}`);
    const globalRef = db.doc("courierOtpLimits/daily");
    const code = String(randomInt(100000, 1000000));
    const challengeId = randomUUID();
    const salt = randomBytes(32).toString("hex");
    const at = now();
    await db.runTransaction(async tx => {
      const [previous, global, binding] = await Promise.all([tx.get(ref), tx.get(globalRef), tx.get(phoneRef(phone))]);
      if (binding.get("conflict") === true) fail("failed-precondition", "Номер указан у нескольких курьеров. Обратитесь к администратору");
      if (Number(previous.get("blockedUntil") || 0) > at) fail("resource-exhausted", "Слишком много неверных кодов. Повторите через 15 минут");
      if (Number(previous.get("resendAt") || 0) > at) fail("resource-exhausted", "Повторную SMS можно отправить через минуту");
      const phoneLimit = nextLimit(previous, at, 5);
      const day = Math.floor(at / 86400_000);
      const dailyCount = global.get("day") === day ? Number(global.get("count") || 0) : 0;
      const configuredLimit = Number(config.smsDailyLimit);
      const dailyLimit = Number.isFinite(configuredLimit) ? configuredLimit : 200;
      if (dailyCount >= Math.max(1, Math.min(dailyLimit, 5000))) fail("resource-exhausted", "Лимит SMS на сегодня исчерпан. Используйте логин и пароль");
      tx.set(globalRef, {day, count: dailyCount + 1});
      tx.set(ref, {...phoneLimit, challengeId, salt, codeHash: digest(`${salt}:${code}`), status: "SENDING",
        expiresAt: at + CODE_TTL, resendAt: at + 60_000,
        failedAttempts: Number(previous.get("blockedUntil") || 0) > 0 ? 0 : Number(previous.get("failedAttempts") || 0),
        blockedUntil: 0, expireAt: admin.firestore.Timestamp.fromMillis(at + 24 * HOUR)});
    });
    let sent = false;
    try { sent = await deps.sendSms(phone, `Код ZaKi: ${code}. Действует 5 минут. Никому не сообщайте.`); } catch { /* Fail closed. */ }
    await db.runTransaction(async tx => {
      const row = await tx.get(ref);
      if (row.get("challengeId") === challengeId) tx.update(ref, {status: sent ? "SENT" : "FAILED"});
    });
    if (!sent) return fail("unavailable", "Не удалось отправить SMS. Повторите через минуту");
    return {challengeId, resendAt: at + 60_000, expiresAt: at + CODE_TTL};
  }
  async function verifyCode(data: any, context: Context) {
    await enabled();
    const phone = courierPhone(data?.phone);
    if (typeof data?.code !== "string" || !/^\d{6}$/.test(data.code) || typeof data?.challengeId !== "string") return fail("invalid-argument", "Введите шестизначный код из SMS");
    await ipLimit(context, "verify", 60);
    const challenge = db.doc(`courierOtpChallenges/${phone.slice(1)}`);
    const proposedUid = `app_${randomUUID()}`;
    const outcome = await db.runTransaction(async tx => {
      const row = await tx.get(challenge);
      const at = now();
      if (Number(row.get("blockedUntil") || 0) > at) return {error: "Слишком много неверных кодов. Повторите через 15 минут"};
      if (row.get("challengeId") !== data.challengeId || row.get("status") !== "SENT" || Number(row.get("expiresAt") || 0) <= at) return {error: "Код истёк или уже использован. Запросите новую SMS"};
      const actual = Buffer.from(digest(`${row.get("salt")}:${data.code}`), "hex");
      const expected = Buffer.from(String(row.get("codeHash") || ""), "hex");
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        const attempts = Number(row.get("failedAttempts") || 0) + 1;
        tx.update(challenge, {failedAttempts: attempts, blockedUntil: attempts >= 5 ? at + 15 * 60_000 : 0});
        return {error: attempts >= 5 ? "Слишком много неверных кодов. Повторите через 15 минут" : "Неверный код из SMS"};
      }
      const binding = await tx.get(phoneRef(phone));
      if (binding.get("conflict") === true) return {error: "Номер указан у нескольких курьеров. Обратитесь к администратору"};
      const id = binding.get("uid") || proposedUid;
      const existingAccount = await tx.get(accountRef(id));
      const user = await tx.get(db.doc(`users/${id}`));
      if (existingAccount.get("disabled") === true || user.get("isBlocked") === true) return {error: "Аккаунт заблокирован. Обратитесь к администратору"};
      if (user.exists && (user.get("role") !== "COURIER" || courierPhone(user.get("phone")) !== phone)) return {error: "Номер аккаунта изменён. Обратитесь к администратору"};
      if (binding.exists && !user.exists && existingAccount.get("kind") !== "APPLICANT") return {error: "Аккаунт недоступен. Обратитесь к администратору"};
      if (!user.exists) {
        // Legacy phone edits are public in the old system. Never bind a new
        // SMS session from a mutable users.phone value or create its duplicate.
        const couriers = await tx.get(db.collection("users").where("role", "==", "COURIER").select("phone"));
        const alreadyUsed = couriers.docs.some(courier => {
          try { return courierPhone(courier.get("phone")) === phone; } catch { return false; }
        });
        if (alreadyUsed) return {error: "Номер уже указан у действующего курьера. Попросите администратора проверить привязку номера"};
      }
      tx.update(challenge, {status: "USED", usedAt: at, failedAttempts: 0});
      tx.set(phoneRef(phone), {uid: id, conflict: false}, {merge: true});
      tx.set(accountRef(id), {phone, kind: user.exists ? "COURIER" : "APPLICANT", verifiedAt: at}, {merge: true});
      return {id};
    });
    if (outcome.error || !outcome.id) return fail("permission-denied", outcome.error || "Вход недоступен");
    return {token: await deps.createToken(outcome.id)};
  }
  async function getState(_data: any, context: Context) {
    const owner = await account(context);
    const [user, application] = await Promise.all([db.doc(`users/${owner.id}`).get(), appRef(owner.id).get()]);
    if (user.exists) {
      if (user.get("isBlocked") === true || user.get("role") !== "COURIER") return fail("permission-denied", "Аккаунт недоступен. Обратитесь к администратору");
      // Never send passwordHash/passwordPlain or document URLs to a new applicant.
      return {status: "APPROVED", courierId: owner.id, phone: owner.phone};
    }
    if (owner.kind !== "APPLICANT") return fail("permission-denied", "Аккаунт удалён. Обратитесь к администратору");
    const row = application.data() || {};
    const photos = await Promise.all(PHOTO_KINDS.map(kind => appRef(owner.id).collection("photos").doc(kind).get()));
    return {status: row.status || "DRAFT", phone: owner.phone, revision: row.revision || 0,
      name: row.name || "", surname: row.surname || "", birthYear: row.birthYear || "", city: row.city || "",
      reason: row.reason || "", photos: PHOTO_KINDS.filter((_kind, index) => photos[index].exists)};
  }
  async function savePhoto(data: any, context: Context) {
    const owner = await account(context);
    if (owner.kind !== "APPLICANT") return fail("failed-precondition", "Анкета уже одобрена");
    const kind = data?.kind;
    if (!PHOTO_KINDS.includes(kind)) return fail("invalid-argument", "Некорректный тип фотографии");
    let jpeg: string;
    try { jpeg = parseConfirmationPhoto(data?.jpeg); } catch { return fail("invalid-argument", "Загрузите фото JPEG до 300 КБ"); }
    await db.runTransaction(async tx => {
      const ref = appRef(owner.id);
      const row = await tx.get(ref);
      if (["PENDING", "APPROVED"].includes(row.get("status"))) fail("failed-precondition", "Анкету на проверке нельзя изменять");
      const accountRow = await tx.get(accountRef(owner.id));
      if (accountRow.get("kind") !== "APPLICANT" || accountRow.get("disabled") === true) fail("permission-denied", "Анкета недоступна");
      tx.set(ref.collection("photos").doc(kind), {jpeg, updatedAt: now()});
      tx.set(ref, {phone: owner.phone, status: row.get("status") || "DRAFT", revision: Number(row.get("revision") || 0) + 1, updatedAt: now()}, {merge: true});
    });
    return {success: true};
  }
  async function submit(data: any, context: Context) {
    const owner = await account(context);
    const fields = applicationFields(data, now());
    await db.runTransaction(async tx => {
      const ref = appRef(owner.id);
      const [row, accountRow, ...photos] = await Promise.all([tx.get(ref), tx.get(accountRef(owner.id)), ...PHOTO_KINDS.map(kind => tx.get(ref.collection("photos").doc(kind)))]);
      if (accountRow.get("kind") !== "APPLICANT" || accountRow.get("disabled") === true) fail("permission-denied", "Анкета недоступна");
      // A retry after a committed submission is harmless; never reopen it.
      if (row.get("status") === "PENDING") return;
      if (row.get("status") === "APPROVED") fail("failed-precondition", "Анкета уже одобрена");
      if (photos.some(photo => !photo.exists)) fail("failed-precondition", "Добавьте паспорт с двух сторон и фото скутера");
      tx.set(ref, {...fields, phone: owner.phone, status: "PENDING", reason: "", submittedAt: now(), updatedAt: now(),
        revision: Number(row.get("revision") || 0) + 1, createdAt: row.get("createdAt") || now()}, {merge: true});
    });
    return getState({}, context);
  }
  function applicationId(data: any): string {
    if (typeof data?.applicationId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(data.applicationId)) return fail("invalid-argument", "Некорректная заявка");
    return data.applicationId;
  }
  async function list(data: any, context: Context) {
    await reviewer(context);
    const status = ["PENDING", "REJECTED", "APPROVED"].includes(data?.status) ? data.status : "PENDING";
    let query = db.collection("courierApplications").where("status", "==", status)
      .orderBy("submittedAt", "desc").orderBy(admin.firestore.FieldPath.documentId(), "desc").limit(50);
    if (data?.after) {
      if (!Number.isFinite(data.after.submittedAt) || typeof data.after.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(data.after.id)) return fail("invalid-argument", "Некорректная страница");
      query = query.startAfter(data.after.submittedAt, data.after.id);
    }
    const snapshot = await query.get();
    const last = snapshot.docs[snapshot.docs.length - 1];
    return {applications: snapshot.docs.map(doc => ({id: doc.id, ...doc.data()})),
      next: snapshot.size === 50 && last ? {submittedAt: last.get("submittedAt"), id: last.id} : null};
  }
  async function detail(data: any, context: Context) {
    await reviewer(context);
    const id = applicationId(data);
    const ref = appRef(id);
    const row = await ref.get();
    if (!row.exists) return fail("not-found", "Заявка не найдена");
    const photos = await Promise.all(PHOTO_KINDS.map(kind => ref.collection("photos").doc(kind).get()));
    return {id, ...row.data(), photos: Object.fromEntries(PHOTO_KINDS.map((kind, index) => [kind, photos[index].get("jpeg") || ""]))};
  }
  async function review(data: any, context: Context) {
    const adminId = await reviewer(context);
    const id = applicationId(data);
    if (!["APPROVED", "REJECTED"].includes(data?.decision) || !Number.isInteger(data?.revision)) return fail("invalid-argument", "Укажите решение и версию заявки");
    const reason = typeof data.reason === "string" ? data.reason.trim() : "";
    if ((data.decision === "REJECTED" && !reason) || reason.length > 1000) return fail("invalid-argument", "Укажите причину отказа (до 1000 символов)");
    const result = await db.runTransaction(async tx => {
      const ref = appRef(id), userRef = db.doc(`users/${id}`);
      const [row, accountRow, user] = await Promise.all([tx.get(ref), tx.get(accountRef(id)), tx.get(userRef)]);
      if (!row.exists) return fail("not-found", "Заявка не найдена");
      if (row.get("status") === data.decision && row.get("reviewedRevision") === data.revision) return {success: true};
      if (row.get("status") !== "PENDING" || row.get("revision") !== data.revision) return fail("aborted", "Заявку уже изменили. Обновите список");
      const binding = await tx.get(phoneRef(row.get("phone")));
      if (accountRow.get("disabled") === true || accountRow.get("phone") !== row.get("phone") || binding.get("uid") !== id || binding.get("conflict") === true) return fail("failed-precondition", "Привязка номера изменилась");
      if (data.decision === "APPROVED") {
        if (user.exists) return fail("already-exists", "Аккаунт уже существует");
        const fields = applicationFields(row.data(), now());
        tx.create(userRef, {...fields, phone: row.get("phone"), role: "COURIER", login: "", selfRegistered: true,
          onboardingStatus: "APPROVED", isOnline: false, isOnShift: false, isBlocked: false, balanceTransferEnabled: true,
          balance: 0, createdAt: now(), fcmToken: "", lastLocation: null});
        tx.update(accountRef(id), {kind: "COURIER"});
      }
      tx.update(ref, {status: data.decision, reason: data.decision === "REJECTED" ? reason : "", reviewedBy: adminId,
        reviewedAt: now(), reviewedRevision: data.revision, revision: data.revision + 1, updatedAt: now()});
      return {success: true};
    });
    return result;
  }
  async function reviewerSession(_data: any, context: Context) {
    await reviewer(context);
    return {success: true};
  }
  async function setActiveOrderLimit(data: any, context: Context) {
    await reviewer(context);
    const {courierId, activeOrderLimit} = data ?? {};
    if (typeof courierId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(courierId)) {
      return fail("invalid-argument", "Выберите курьера");
    }
    if (!isActiveOrderLimit(activeOrderLimit)) {
      return fail("invalid-argument", "Лимит должен быть равен 1 или 2");
    }
    const ref = db.doc(`users/${courierId}`);
    await db.runTransaction(async tx => {
      const user = await tx.get(ref);
      if (!user.exists || user.get("role") !== "COURIER") return fail("not-found", "Курьер не найден");
      tx.update(ref, {activeOrderLimit});
    });
    return {activeOrderLimit};
  }
  async function manage(data: any, context: Context) {
    await reviewer(context);
    const id = applicationId(data);
    const ref = db.doc(`users/${id}`);
    await db.runTransaction(async tx => {
      const user = await tx.get(ref);
      if (!user.exists || user.get("selfRegistered") !== true) return fail("not-found", "Курьер не найден");
      const updates = data?.profile ? applicationFields(data.profile, now()) : {};
      if (data?.profile && courierPhone(data.profile.phone) !== courierPhone(user.get("phone"))) return fail("failed-precondition", "Для смены подтверждённого номера используйте привязку телефона");
      if (data?.isBlocked !== undefined && typeof data.isBlocked !== "boolean") return fail("invalid-argument", "Некорректный статус блокировки");
      tx.update(ref, {...updates, ...(data.isBlocked !== undefined ? {isBlocked: data.isBlocked, ...(data.isBlocked ? {isOnShift: false} : {})} : {})});
    });
    return {success: true};
  }
  async function remove(data: any, context: Context) {
    const deletedBy = await reviewer(context);
    const id = applicationId(data);
    await db.runTransaction(async tx => {
      const ref = db.doc(`users/${id}`);
      const [user, owner] = await Promise.all([tx.get(ref), tx.get(accountRef(id))]);
      // A repeated request after a lost response must remain harmless.
      if (!user.exists && owner.get("kind") === "DELETED") return;
      if (!user.exists || user.get("role") !== "COURIER" || user.get("selfRegistered") !== true) {
        return fail("not-found", "SMS-курьер не найден");
      }
      const [deliveries, chains] = await Promise.all([
        tx.get(db.collection("deliveries").where("courierId", "==", id).where("status", "==", "IN_PROGRESS").limit(1)),
        tx.get(db.collection("delivery_chains").where("courierId", "==", id).where("status", "==", "IN_PROGRESS").limit(1)),
      ]);
      if (!deliveries.empty || !chains.empty) {
        return fail("failed-precondition", "Сначала завершите или переназначьте активные доставки курьера");
      }
      const phone = courierPhone(owner.get("phone") || user.get("phone"));
      const challengeRef = db.doc(`courierOtpChallenges/${phone.slice(1)}`);
      const [binding, challenge] = await Promise.all([tx.get(phoneRef(phone)), tx.get(challengeRef)]);
      // Disable the old identity, but release its phone for a new application.
      // Revoke pending OTPs while preserving their rate/attempt counters.
      tx.set(accountRef(id), {kind: "DELETED", disabled: true, deletedAt: now(), deletedBy}, {merge: true});
      if (binding.get("uid") === id) tx.delete(binding.ref);
      if (challenge.exists) tx.update(challengeRef, {status: "REVOKED"});
      tx.delete(ref);
      tx.delete(appRef(id));
      for (const kind of PHOTO_KINDS) tx.delete(appRef(id).collection("photos").doc(kind));
    });
    return {success: true};
  }
  async function bindPhone(data: any, context: Context) {
    const reviewerId = await reviewer(context);
    const id = applicationId(data), phone = courierPhone(data?.phone);
    await db.runTransaction(async tx => {
      const userRef = db.doc(`users/${id}`);
      const [user, binding, owner] = await Promise.all([tx.get(userRef), tx.get(phoneRef(phone)), tx.get(accountRef(id))]);
      if (!user.exists || user.get("role") !== "COURIER") return fail("not-found", "Курьер не найден");
      if ((binding.get("uid") && binding.get("uid") !== id) || (binding.get("conflict") === true && data.resolveConflict !== true)) return fail("already-exists", "Номер уже привязан или содержит дубли. Проверьте владельца номера");
      let oldPhone: string | null = null;
      try { oldPhone = owner.get("phone") || courierPhone(user.get("phone")); } catch { /* Old data can be empty or invalid. */ }
      const oldBinding = oldPhone && oldPhone !== phone ? await tx.get(phoneRef(oldPhone)) : null;
      if (oldBinding?.get("uid") === id) tx.delete(oldBinding.ref);
      tx.set(phoneRef(phone), {uid: id, conflict: false, boundBy: reviewerId, boundAt: now()});
      // Do not silently establish a session: the courier must still prove possession by SMS.
      if (owner.exists) tx.update(accountRef(id), {phone, verifiedAt: null});
      tx.update(userRef, {phone});
    });
    return {success: true};
  }
  return {requestCode, verifyCode, getState, savePhoto, submit, list, detail, review, reviewerSession,
    setActiveOrderLimit, manage, remove, bindPhone};
}
