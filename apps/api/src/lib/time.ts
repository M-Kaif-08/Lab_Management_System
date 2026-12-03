import { HttpError } from '../middlewares/errorHandler.js';

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
}

export interface LocalDayRange {
  date: string;
  timeZone: string;
  start: Date;
  end: Date;
}

function assertTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return 'UTC';
  }
}

function partsInTimeZone(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  const parts = formatter.formatToParts(date);
  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second)
  };
}

/** Milliseconds that local wall-clock time is ahead of UTC at this instant. */
function offsetMs(date: Date, timeZone: string): number {
  const parts = partsInTimeZone(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  const flooredInstant = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - flooredInstant;
}

function parseDateKey(dateKey: string): LocalDateParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) throw new HttpError(400, 'Date must use the YYYY-MM-DD format');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new HttpError(400, `Invalid calendar date: ${dateKey}`);
  }
  return { year, month, day };
}

function addDays(parts: LocalDateParts, amount: number): LocalDateParts {
  const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + amount));
  return {
    year: next.getUTCFullYear(),
    month: next.getUTCMonth() + 1,
    day: next.getUTCDate()
  };
}

function toDateKey(parts: LocalDateParts): string {
  return `${parts.year.toString().padStart(4, '0')}-${parts.month
    .toString()
    .padStart(2, '0')}-${parts.day.toString().padStart(2, '0')}`;
}

/** Convert a local (lab timezone) midnight into the corresponding UTC instant. */
function midnightUtc(parts: LocalDateParts, timeZone: string): Date {
  const target = Date.UTC(parts.year, parts.month - 1, parts.day);
  let guess = target;
  // Two iterations are enough for current DST rules; the third guards
  // unusual transitions around midnight.
  for (let i = 0; i < 3; i += 1) {
    const offset = offsetMs(new Date(guess), timeZone);
    const next = target - offset;
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

export function todayInTimeZone(timeZone: string): string {
  const tz = assertTimeZone(timeZone);
  const parts = partsInTimeZone(new Date(), tz);
  return toDateKey({ year: parts.year, month: parts.month, day: parts.day });
}

export function resolveLocalDay(dateKey: string | undefined, timeZone: string): LocalDayRange {
  const tz = assertTimeZone(timeZone);
  const key = dateKey || todayInTimeZone(tz);
  const parts = parseDateKey(key);
  const start = midnightUtc(parts, tz);
  const end = midnightUtc(addDays(parts, 1), tz);
  return { date: key, timeZone: tz, start, end };
}

export function resolveLocalRange(
  fromKey: string | undefined,
  toKey: string | undefined,
  timeZone: string
): { timeZone: string; from: string; to: string; start: Date; end: Date; days: string[] } {
  const tz = assertTimeZone(timeZone);
  const today = todayInTimeZone(tz);
  const from = fromKey || toKey || today;
  const to = toKey || fromKey || today;

  if (from > to) throw new HttpError(400, 'The start date must be on or before the end date');

  const startParts = parseDateKey(from);
  const endParts = parseDateKey(to);
  const dayCount =
    (Date.UTC(endParts.year, endParts.month - 1, endParts.day) -
      Date.UTC(startParts.year, startParts.month - 1, startParts.day)) /
    86_400_000;
  if (dayCount > 92) throw new HttpError(400, 'Date ranges are limited to 92 days');

  const days: string[] = [];
  for (let i = 0; i <= dayCount; i += 1) {
    days.push(toDateKey(addDays(startParts, i)));
  }

  return {
    timeZone: tz,
    from,
    to,
    start: midnightUtc(startParts, tz),
    end: midnightUtc(addDays(endParts, 1), tz),
    days
  };
}
