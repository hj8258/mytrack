// Calendar-date helpers. Dates are local calendar days stored as 'YYYY-MM-DD'.
// All arithmetic runs on UTC day numbers, so daylight saving changes never shift a day.

export type ISODate = string;

const DAY_MS = 86_400_000;

export function parse(d: ISODate): { y: number; m: number; day: number } {
  const [y, m, day] = d.split('-').map(Number);
  return { y, m, day };
}

export function fromParts(y: number, m: number, day: number): ISODate {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Days since 1970-01-01 for a calendar date. */
export function dayNumber(d: ISODate): number {
  const { y, m, day } = parse(d);
  return Math.round(Date.UTC(y, m - 1, day) / DAY_MS);
}

export function fromDayNumber(n: number): ISODate {
  const dt = new Date(n * DAY_MS);
  return fromParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(d: ISODate, n: number): ISODate {
  return fromDayNumber(dayNumber(d) + n);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return dayNumber(a) - dayNumber(b);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function weekday(d: ISODate): number {
  // 1970-01-01 was a Thursday (4).
  return ((((dayNumber(d) + 3) % 7) + 7) % 7) + 1;
}

/** Monday of the week containing d. */
export function weekStart(d: ISODate): ISODate {
  return addDays(d, 1 - weekday(d));
}

export function monthStart(d: ISODate): ISODate {
  const { y, m } = parse(d);
  return fromParts(y, m, 1);
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthEnd(d: ISODate): ISODate {
  const { y, m } = parse(d);
  return fromParts(y, m, daysInMonth(y, m));
}

export function addMonths(d: ISODate, n: number): ISODate {
  const { y, m } = parse(d);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return fromParts(ny, nm, 1);
}

export function today(now: Date = new Date()): ISODate {
  return fromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function* eachDay(from: ISODate, to: ISODate): Generator<ISODate> {
  for (let n = dayNumber(from), end = dayNumber(to); n <= end; n++) yield fromDayNumber(n);
}

export function minDate(a: ISODate, b: ISODate): ISODate {
  return a < b ? a : b;
}
export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a > b ? a : b;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const weekdayName = (wd: number) => WEEKDAYS[wd - 1];
export const weekdayShort = (wd: number) => WEEKDAYS[wd - 1].slice(0, 3);
export const monthName = (m: number) => MONTHS[m - 1];

export function formatLong(d: ISODate): string {
  const { y, m, day } = parse(d);
  return `${weekdayName(weekday(d))}, ${day} ${monthName(m)} ${y}`;
}

export function formatShort(d: ISODate): string {
  const { m, day } = parse(d);
  return `${day} ${monthName(m).slice(0, 3)}`;
}
