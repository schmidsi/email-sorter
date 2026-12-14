import type { RunRow } from '../../../src/dashboard.ts';

interface Options {
  now?: Date;
  /** IANA zone. Defaults to the browser's. */
  timeZone?: string;
}

function parts(date: Date, timeZone: string | undefined) {
  const map: Record<string, string> = {};
  const format = new Intl.DateTimeFormat('en-GB', {
    ...(timeZone && { timeZone }),
    hourCycle: 'h23',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  for (const { type, value } of format.formatToParts(date)) map[type] = value;
  return map as Record<
    'year' | 'month' | 'day' | 'hour' | 'minute' | 'second',
    string
  >;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const monthNumber = (short: string) => MONTHS.indexOf(short) + 1;
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A compact local time: the clock for today, day and month for this year, the
 * date for older ones. An unparseable value is returned as it is.
 */
export function formatTime(
  iso: string | undefined,
  { now = new Date(), timeZone }: Options = {},
): string {
  if (iso === undefined) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const t = parts(date, timeZone);
  const today = parts(now, timeZone);
  const clock = `${t.hour}:${t.minute}`;
  if (t.year !== today.year)
    return `${t.year}-${pad(monthNumber(t.month))}-${pad(Number(t.day))}`;
  if (t.month === today.month && t.day === today.day) return clock;
  return `${Number(t.day)} ${t.month} ${clock}`;
}

/** The whole local timestamp, with the zone, for a tooltip. */
export function fullTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const t = parts(date, timeZone);
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    `${t.year}-${pad(monthNumber(t.month))}-${pad(Number(t.day))} ` +
    `${t.hour}:${t.minute}:${t.second} (${zone})`
  );
}

/** "10:05, main, live, 12 messages, running": one run in a selector. */
export function runLabel(run: RunRow, options: Options = {}): string {
  const { total } = run.tally;
  return [
    formatTime(run.startedAt, options),
    run.account,
    run.live ? 'live' : 'dry',
    `${total} ${total === 1 ? 'message' : 'messages'}`,
    ...(run.running ? ['running'] : []),
  ].join(', ');
}
