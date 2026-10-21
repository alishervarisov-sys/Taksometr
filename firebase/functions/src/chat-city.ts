/** Chat-only identity. Do not rewrite operational city fields used by dispatch. */
export function chatCityKey(value: unknown): string {
  const city = String(value || "").toLowerCase().replace(/ё/g, "е").replace(/[ \t\r\n]+/g, " ").trim();
  // Merge confirmed aliases only. Region/district suffixes may distinguish homonyms.
  return ["бохтар", "бохтар (курган-тюбе)", "бохтар (город, хатлонская область)",
    "курган-тюбе", "курган тюбе", "кургонтеппа"].includes(city) ? "бохтар" : city;
}

export const chatCityTitle = (key: string, original: string) => key === "бохтар" ? "Бохтар" : original.trim();
