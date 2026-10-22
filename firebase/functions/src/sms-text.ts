/** Unicode SMS: reserve two 67-code-unit concatenated segments. */
export const SMS_LIMIT = 134;
export const APP_LINK = "https://clck.ru/3TuGb6";

export function compactSms(original: string): string {
  let text = original
    .replace(/Салом! (?:Расонандаи|Курьери) ZaKi фармоиши шуморо қабул кард\.\s*(?:Расонанда: )?/g,
      "ZaKi: фармоиш қабул шуд. Курьер: ")
    .replace(/Фармоиши ZaKi анҷом ёфт\./g, "ZaKi: фармоиш анҷом ёфт.")
    .replace(/Навъи хидмат: /g, "Хидмат: ")
    .replace(/Нархи қатъӣ: /g, "Нарх: ")
    .replace(/Пардохт аз рӯи ҳисобгар\./g, "Пардохт бо ҳисобгар.")
    .replace(/Нишонаи гирифтани фармоиш: /g, "Гирифтан: ")
    .replace(/Курьер тақрибан пас аз (\d+) дақиқа мерасад\./g, "Тақр. $1 дақ. мерасад.")
    .replace(/Рақами фармоиш: /g, "№")
    .replace(/Масофа: /g, "")
    .replace(/Маблағи умумӣ: /g, "Ҳамагӣ: ")
    .replace(/сомонӣ/g, "сом.")
    .replace(/Барномаи ZaKi-ро боргирӣ кунед: /g, "Барнома: ")
    .replace(/Рамзи тасдиқи супоридан: /g, "Рамз: ")
    .replace(/Рамзро ба курьер танҳо ҳангоми гирифтани фармоиш гӯед\./g,
      "Рамзро танҳо ҳангоми гирифтан гӯед.")
    .replace(/ZaKi Taxi\s+Ваш водитель уже назначен\./g, "ZaKi Taxi: водитель назначен.")
    .replace(/Водитель: /g, "")
    .replace(/Телефон: /g, "Тел: ")
    .replace(/Автомобиль: /g, "Авто: ")
    .replace(/Госномер: /g, "№")
    .replace(/Спасибо, что выбрали ZaKi Taxi\./g, "Спасибо!")
    .replace(/\s+/g, " ").trim();

  // Every delivery completion keeps the existing application link.
  if (text.startsWith("ZaKi: фармоиш анҷом ёфт.") && !text.includes(APP_LINK)) {
    text += ` Барнома: ${APP_LINK}`;
  }
  if (text.length > SMS_LIMIT) {
    text = text.replace(/ ?(?:Ташаккур!|Спасибо!)/g, "")
      .replace(/Барнома: /g, "")
      .replace(/Хидмат: /g, "")
      .replace(/Тақр\. (\d+) дақ\. мерасад\./g, "~$1 дақ.")
      .replace(/Рамзро танҳо ҳангоми гирифтан гӯед\./g, "Танҳо ҳангоми гирифтан гӯед.")
      .replace(/ZaKi: фармоиш анҷом ёфт\./g, "ZaKi: анҷом ёфт.")
      .replace(/ZaKi: фармоиш қабул шуд\./g, "ZaKi: қабул шуд.");
  }
  // Only descriptive fields may be abbreviated. Keep an explicit ellipsis;
  // transactional values and the instruction about when to share the code stay intact.
  const shorten = (pattern: RegExp, minimum: number) => {
    if (text.length <= SMS_LIMIT) return;
    text = text.replace(pattern, (_match, prefix: string, value: string, suffix: string) => {
      const keep = Math.max(minimum, value.length - (text.length - SMS_LIMIT) - 1);
      if (keep >= value.length) return prefix + value + suffix;
      let part = value.slice(0, keep).trimEnd();
      if (/[\uD800-\uDBFF]$/.test(part)) part = part.slice(0, -1);
      return prefix + part + "…" + suffix;
    });
  };
  shorten(/(Гирифтан: )(.+?)(\.(?= Тақр\.| ~\d| Рамз:|$))/, 8);
  shorten(/(Курьер: )(.+?)(?=, тел:|\.(?: |$))()/, 3);
  shorten(/(ZaKi Taxi: водитель назначен\. )(.+?)( Тел:)/, 3);
  shorten(/(Авто: )(.+?)( Цвет:| №|$)/, 8);
  shorten(/(Цвет: )(.+?)( №|$)/, 3);
  return text;
}

/** Never silently cut a phone, amount, URL or recipient-code instruction. */
export function smsFits(text: string): boolean {
  return text.length > 0 && text.length <= SMS_LIMIT;
}
