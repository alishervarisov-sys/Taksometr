import * as functions from "firebase-functions";
import {createHash} from "crypto";

export type ChatSharedPoint = {latitude: number; longitude: number; address: string; timestamp?: number};
export type ChatShare = {deliveryId: string; status: string; pickup?: ChatSharedPoint; destination?: ChatSharedPoint;
  point?: ChatSharedPoint; source?: string; courierName: string; amount: number | null; snapshotAt: number};

export const ZAKI_STICKERS: Record<string, string> = {
  ZAKI_ON_WAY: "Еду!", ZAKI_ARRIVED: "На месте", ZAKI_DELIVERED: "Доставлено!",
  ZAKI_THANKS: "Спасибо!", ZAKI_HELP: "Нужна помощь", ZAKI_READY: "На связи",
};
export const ZAKI_ADMIN_STICKERS: Record<string, string> = {
  ZAKI_ADMIN_ACCEPTED: "Принято!", ZAKI_ADMIN_CHECKING: "Проверяю", ZAKI_ADMIN_WAIT: "Ожидайте",
  ZAKI_ADMIN_CONTACT: "Свяжитесь со мной", ZAKI_ADMIN_THANKS: "Спасибо за работу!", ZAKI_ADMIN_SHIFT: "Удачной смены!",
};
function invalid(message: string): never { throw new functions.https.HttpsError("invalid-argument", message); }
export function parseChatContent(data: any, administrator = false) {
  const type = data?.type || "TEXT";
  let text = typeof data?.text === "string" ? data.text.trim() : "";
  let attachment: {base64: string; mime: string; bytes: number} | undefined;
  let stickerId = "", durationMs = 0;
  let poll: {question: string; options: string[]; counts: number[]; closed: boolean} | undefined;
  if (type === "TEXT") {
    if (!text || text.length > 2000) invalid("Сообщение должно содержать от 1 до 2000 символов");
  } else if (type === "POLL") {
    const question = typeof data?.question === "string" ? data.question.trim() : "";
    const options = Array.isArray(data?.options) ? data.options.map((option: unknown) => typeof option === "string" ? option.trim() : "") : [];
    if (!question || question.length > 300 || options.length < 2 || options.length > 8 || options.some((option: string) => !option || option.length > 100) || new Set(options).size !== options.length) invalid("Укажите вопрос и от 2 до 8 разных вариантов");
    poll = {question, options, counts: options.map(() => 0), closed: false};
    text = `Опрос: ${question}`;
  } else if (type === "STICKER") {
    stickerId = typeof data.stickerId === "string" ? data.stickerId : "";
    const adminSticker = Object.prototype.hasOwnProperty.call(ZAKI_ADMIN_STICKERS, stickerId);
    if (adminSticker && !administrator) invalid("Этот смайлик доступен только администратору");
    if (!adminSticker && !Object.prototype.hasOwnProperty.call(ZAKI_STICKERS, stickerId)) invalid("Неизвестный смайлик ZaKi");
    text = adminSticker ? `ZaKi Админ · ${ZAKI_ADMIN_STICKERS[stickerId]}` : `ZaKi · ${ZAKI_STICKERS[stickerId]}`;
  } else if (type === "PHOTO" || type === "VOICE" || type === "VIDEO") {
    const base64 = data?.base64;
    const limit = type === "PHOTO" ? 200 * 1024 : type === "VIDEO" ? 650 * 1024 : 300 * 1024;
    if (typeof base64 !== "string" || base64.length > Math.ceil(limit / 3) * 4 ||
      base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) invalid("Вложение повреждено или слишком большое");
    const bytes = Buffer.from(base64, "base64");
    if (bytes.length < 16 || bytes.length > limit || bytes.toString("base64") !== base64) invalid("Вложение повреждено или слишком большое");
    if (type === "PHOTO") {
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) invalid("Отправьте сжатое фото JPEG");
      text = "📷 Фото";
    } else if (type === "VIDEO") {
      durationMs = data.durationMs;
      const webm = bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
      const mp4 = bytes.toString("ascii", 4, 8) === "ftyp";
      if (!Number.isInteger(durationMs) || durationMs < 500 || durationMs > 30000 ||
        !((data.mime === "video/webm" && webm) || (data.mime === "video/mp4" && mp4))) invalid("Отправьте сжатое видео WebM/MP4 до 30 секунд и 650 КБ");
      text = "🎬 Видео";
    } else {
      durationMs = data.durationMs;
      if (!Number.isInteger(durationMs) || durationMs < 500 || durationMs > 60000 || bytes.toString("ascii", 4, 8) !== "ftyp" ||
        !["M4A ", "isom", "mp42", "3gp4"].includes(bytes.toString("ascii", 8, 12))) invalid("Голосовое сообщение должно быть в формате M4A, до 60 секунд");
      text = "🎤 Голосовое сообщение";
    }
    attachment = {base64, bytes: bytes.length, mime: type === "PHOTO" ? "image/jpeg" : type === "VIDEO" ? data.mime : "audio/mp4"};
  } else invalid("Неподдерживаемое сообщение");
  const fingerprint = createHash("sha256").update(JSON.stringify({type, text, stickerId, durationMs, poll, ...(type === "VIDEO" ? {mime: attachment?.mime} : {}), base64: attachment?.base64 || ""})).digest("hex");
  return {type: type as string, text, stickerId, durationMs, poll, share: undefined as ChatShare | undefined, attachment, fingerprint};
}
