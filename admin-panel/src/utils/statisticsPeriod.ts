export type StatisticsPeriod = 'today' | 'yesterday' | 'week' | 'month' | 'year' | 'custom';
const DAY = 86400000;
const DUSHANBE_OFFSET = 5 * 3600000;

export function dushanbeDayStart(now = Date.now()): number {
  return Math.floor((now + DUSHANBE_OFFSET) / DAY) * DAY - DUSHANBE_OFFSET;
}

/** Calendar days in Dushanbe, independent of the administrator's device zone. */
export function statisticsDateRange(period: StatisticsPeriod, customStart = '', customEnd = '', now = Date.now()) {
  const today = dushanbeDayStart(now);
  const local = new Date(now + DUSHANBE_OFFSET);
  const year = local.getUTCFullYear(), month = local.getUTCMonth(), day = local.getUTCDate();
  switch (period) {
    case 'today': return { startDate: today, endDate: now };
    case 'yesterday': return { startDate: today - DAY, endDate: today - 1 };
    case 'week': return { startDate: today - 7 * DAY, endDate: now };
    case 'month': return { startDate: Date.UTC(year, month - 1, day) - DUSHANBE_OFFSET, endDate: now };
    case 'year': return { startDate: Date.UTC(year - 1, month, day) - DUSHANBE_OFFSET, endDate: now };
    case 'custom':
      if (customStart && customEnd) {
        return {
          startDate: Date.parse(`${customStart}T00:00:00+05:00`),
          endDate: Date.parse(`${customEnd}T00:00:00+05:00`) + DAY - 1,
        };
      }
      return { startDate: now - DAY, endDate: now };
  }
}
