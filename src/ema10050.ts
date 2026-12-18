/**
 * The "100/50" model engine (v0.6.0): Plan C's "Bitcoin 100/50 Model" — the
 * 100-week exponential moving average of the weekly close and a line 50% below it.
 * PURE — no I/O, no clock, no globals, no dependencies. Every value is computed from
 * the daily closes it is given; nothing is fitted and nothing is hard-coded except the
 * definitions below. After Plan C (@TheRealPlanC), 2026-12-18; an independent
 * re-implementation that reproduces every number he published that day on Coin Metrics
 * PriceUSD closes (scripts/reference/ema10050_reference.py is the reference).
 *
 * DEFINITIONS
 *   Weekly close   = the close of each Sunday (weeks run Monday..Sunday, UTC). A week
 *                    whose Sunday is missing from the input (a gap) is closed by its last
 *                    available day, provided a later day exists; the newest week is never
 *                    closed without its Sunday (it is the week in progress).
 *   Weekly EMA W   = alpha = 2 / (100 + 1); W0 = the first weekly close;
 *                    Wk = alpha * C_k + (1 - alpha) * W(k-1); run over the whole input.
 *   Daily value    = E(d) = alpha * close(d) + (1 - alpha) * W(last week closed strictly
 *                    before d) — the live value of the unfinished weekly bar; on the day
 *                    that closes a week it equals that week's W. Days before the first
 *                    weekly close have no value.
 *   Lower line     = 0.5 * E(d)  ("50% below").
 *   Deviation      = close(d) / E(d) - 1. "Below by more than X" means deviation < -X.
 *   Statistics     = over the daily closes from 2013-12-01 (or the first day with a value,
 *                    if later) to the last close.
 *   Cycle windows  = two calendar years every four years from 2014: 2014-15, 2018-19,
 *                    2022-23, 2026-27, ... The window holding the last close is cut there
 *                    and flagged in progress; windows without data are omitted.
 */

// ---------------------------------------------------------------------------
// Constants (definitions, not fitted values) — the one place they live.
// ---------------------------------------------------------------------------

/** EMA length in weeks. */
export const EMA_SPAN_WEEKS = 100;
/** EMA smoothing factor: 2 / (span + 1). */
export const EMA_ALPHA = 2 / (EMA_SPAN_WEEKS + 1);
/** The lower line as a fraction of the EMA ("50% below"). */
export const LOWER_FRACTION = 0.5;
/** Day of the week that closes a weekly bar (JavaScript getUTCDay: Sunday = 0). */
export const WEEK_CLOSE_WEEKDAY = 0;
/** "Days below the EMA by more than X%" thresholds, in percent. */
export const THRESHOLDS_PCT: readonly number[] = Object.freeze([20, 30, 40, 50]);
/** First day of the statistics sample (his numbers need a start between 2013-11-18 and 2013-12-05). */
export const SAMPLE_START = '2013-12-01';
/** Cycle windows: CYCLE_LENGTH_YEARS calendar years starting every CYCLE_EVERY_YEARS years from CYCLE_FIRST_YEAR. */
export const CYCLE_FIRST_YEAR = 2014;
export const CYCLE_EVERY_YEARS = 4;
export const CYCLE_LENGTH_YEARS = 2;
/** At most this many dates of closes below the lower line are kept (the count is always exact). */
export const MAX_LISTED_DATES = 10;

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** One daily close. */
export interface EmaObservation {
  date: string;
  usd: number;
}

/** One day of the daily series: the close, the live EMA (null before the first weekly close). */
export interface EmaDay {
  date: string;
  close: number;
  ema: number | null;
}

/** One weekly close of the weekly EMA. */
export interface EmaWeek {
  /** The day that closed the week (a Sunday unless the Sunday is missing). */
  date: string;
  close: number;
  /** W after this week. */
  ema: number;
}

/** Values on one day. */
export interface EmaPoint {
  date: string;
  close: number;
  ema: number;
  lower: number;
  /** close / ema - 1 (a fraction). */
  deviation: number;
}

export interface EmaStatistics {
  /** The last close and its values. */
  asOf: EmaPoint;
  /** The sample the shares and counts are taken over (inclusive). */
  sample: { start: string; end: string; days: number };
  /** Closes with deviation > 0, and the rest (deviation <= 0). */
  above: number;
  below: number;
  /** Shares in percent of sample.days. */
  pctAbove: number;
  pctBelow: number;
  /** Closes below the lower line (deviation < -(1 - LOWER_FRACTION)); dates capped at MAX_LISTED_DATES, oldest first. */
  belowLower: { count: number; dates: string[] };
  /** Closes whose deviation is lower than the last close's, and their share of sample.days in percent. */
  furtherBelow: { count: number; pct: number };
}

export interface EmaCycle {
  /** Month and year of the deepest close, e.g. "Jan 2015". */
  label: string;
  /** Calendar window (inclusive). */
  start: string;
  end: string;
  /** Last day counted: end, or the last close for the window in progress. */
  to: string;
  inProgress: boolean;
  /** Daily closes with a value in the window. */
  days: number;
  deepest: { date: string; deviation: number; close: number; ema: number };
  /** Closes below the EMA by more than each threshold, in THRESHOLDS_PCT order. */
  daysBelow: number[];
}

export interface EmaResult {
  firstDate: string;
  lastDate: string;
  points: number;
  /** First day with a value (the first weekly close). */
  firstEmaDate: string;
  /** The newest closed week (date that closed it and W after it). */
  lastWeek: { date: string; ema: number };
  stats: EmaStatistics;
  cycles: EmaCycle[];
}

// ---------------------------------------------------------------------------
// Calendar helpers
// ---------------------------------------------------------------------------

/** UTC ms of a YYYY-MM-DD date; NaN when malformed. */
export function dayMs(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return NaN;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === date ? ms : NaN;
}

/** Monday-to-Sunday week number (any fixed origin): equal for the days of one week. */
export function weekIndex(date: string): number {
  const dn = Math.floor(dayMs(date) / DAY_MS); // 1970-01-01 (a Thursday) is day 0; 1970-01-05 a Monday
  return Math.floor((dn - 4) / 7);
}

/** True when the date is the weekday that closes a weekly bar (Sunday). */
export function isWeekClose(date: string): boolean {
  return new Date(dayMs(date)).getUTCDay() === WEEK_CLOSE_WEEKDAY;
}

/** The last week-closing weekday (Sunday) strictly before `date`. */
export function lastWeekCloseBefore(date: string): string {
  const ms = dayMs(date);
  const wd = new Date(ms).getUTCDay();
  const back = ((wd - WEEK_CLOSE_WEEKDAY + 7) % 7) || 7;
  return new Date(ms - back * DAY_MS).toISOString().slice(0, 10);
}

/** "Jan 2015" for a YYYY-MM-DD date. */
export function monthLabel(date: string): string {
  return MONTHS[Number(date.slice(5, 7)) - 1] + ' ' + date.slice(0, 4);
}

/** Whether calendar year y opens a cycle window. */
export function opensCycle(y: number): boolean {
  return y >= CYCLE_FIRST_YEAR && (y - CYCLE_FIRST_YEAR) % CYCLE_EVERY_YEARS === 0;
}

// ---------------------------------------------------------------------------
// Input check
// ---------------------------------------------------------------------------

/** A sorted copy of the closes; throws on a malformed date, a duplicate or a close that is not > 0. */
export function sortedCloses(rows: readonly EmaObservation[]): EmaObservation[] {
  const out = rows.map((r) => ({ date: r.date, usd: r.usd }));
  for (const r of out) {
    if (!Number.isFinite(dayMs(r.date))) throw new Error(`malformed date: ${String(r.date)}`);
    if (!(typeof r.usd === 'number' && Number.isFinite(r.usd) && r.usd > 0)) throw new Error(`invalid close on ${r.date}`);
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (let i = 1; i < out.length; i++) {
    if (out[i]!.date === out[i - 1]!.date) throw new Error(`duplicate date: ${out[i]!.date}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Weekly EMA and the daily series
// ---------------------------------------------------------------------------

/** Day numbers (days since 1970-01-01) of sorted, validated rows. */
function dayNumbers(rows: readonly EmaObservation[]): number[] {
  return rows.map((r) => Math.round(dayMs(r.date) / DAY_MS));
}

/**
 * Whether row i closes its week: a Sunday, or (a gap) the next row falls in a later
 * week. 1970-01-01 (day 0) was a Thursday, so (dn - 4) / 7 counts Monday-to-Sunday
 * weeks and (dn + 4) % 7 is the getUTCDay weekday.
 */
function closesWeek(dn: readonly number[], i: number): boolean {
  const d = dn[i]!;
  if ((d + 4) % 7 === WEEK_CLOSE_WEEKDAY) return true;
  const next = dn[i + 1];
  return next !== undefined && Math.floor((next - 4) / 7) !== Math.floor((d - 4) / 7);
}

/** The weekly closes and W after each (input in any order; see sortedCloses). */
export function weeklyEma(input: readonly EmaObservation[]): EmaWeek[] {
  return weeklyOf(sortedCloses(input));
}

function weeklyOf(rows: readonly EmaObservation[]): EmaWeek[] {
  const dn = dayNumbers(rows);
  const out: EmaWeek[] = [];
  let w: number | null = null;
  for (let i = 0; i < rows.length; i++) {
    if (!closesWeek(dn, i)) continue;
    const c = rows[i]!.usd;
    w = w === null ? c : EMA_ALPHA * c + (1 - EMA_ALPHA) * w;
    out.push({ date: rows[i]!.date, close: c, ema: w });
  }
  return out;
}

/** Every day with its live EMA value (null before the first weekly close). */
export function dailySeries(input: readonly EmaObservation[]): EmaDay[] {
  return dailyOf(sortedCloses(input));
}

function dailyOf(rows: readonly EmaObservation[]): EmaDay[] {
  const dn = dayNumbers(rows);
  const out: EmaDay[] = [];
  let w: number | null = null; // W of the last week closed strictly before the current day
  for (let i = 0; i < rows.length; i++) {
    const { date, usd } = rows[i]!;
    const wk = closesWeek(dn, i);
    let ema: number | null;
    if (w === null) ema = wk ? usd : null;
    else ema = EMA_ALPHA * usd + (1 - EMA_ALPHA) * w;
    if (wk) w = ema;
    out.push({ date, close: usd, ema });
  }
  return out;
}

/** The live EMA on a day from that day's price and W of the week before (the "now" value). */
export function liveEma(price: number, previousW: number): number {
  return EMA_ALPHA * price + (1 - EMA_ALPHA) * previousW;
}

function pointOf(d: EmaDay): EmaPoint {
  const ema = d.ema as number;
  return { date: d.date, close: d.close, ema, lower: LOWER_FRACTION * ema, deviation: d.close / ema - 1 };
}

// ---------------------------------------------------------------------------
// Statistics and cycle table
// ---------------------------------------------------------------------------

/** The statistics of a daily series (its last day must carry a value). */
export function emaStatistics(series: readonly EmaDay[]): EmaStatistics {
  const valued = series.filter((d) => d.ema !== null);
  const last = series[series.length - 1];
  if (!last || last.ema === null) throw new Error('the last close has no 100-week EMA (fewer than one weekly close)');
  const asOf = pointOf(last);
  const first = valued[0]!.date;
  const start = first > SAMPLE_START ? first : SAMPLE_START;
  const sample = valued.filter((d) => d.date >= start);
  const n = sample.length;
  let above = 0;
  let further = 0;
  const lowerDev = LOWER_FRACTION - 1;
  const below: string[] = [];
  let belowCount = 0;
  for (const d of sample) {
    const dev = d.close / (d.ema as number) - 1;
    if (dev > 0) above++;
    if (dev < asOf.deviation) further++;
    if (dev < lowerDev) {
      belowCount++;
      if (below.length < MAX_LISTED_DATES) below.push(d.date);
    }
  }
  return {
    asOf,
    sample: { start: sample[0]!.date, end: asOf.date, days: n },
    above,
    below: n - above,
    pctAbove: (above / n) * 100,
    pctBelow: ((n - above) / n) * 100,
    belowLower: { count: belowCount, dates: below },
    furtherBelow: { count: further, pct: (further / n) * 100 },
  };
}

/** The cycle table of a daily series: one row per window with data, oldest first. */
export function cycleTable(series: readonly EmaDay[]): EmaCycle[] {
  const valued = series.filter((d) => d.ema !== null);
  if (valued.length === 0) return [];
  const lastDate = valued[valued.length - 1]!.date;
  const firstYear = Number(valued[0]!.date.slice(0, 4));
  const lastYear = Number(lastDate.slice(0, 4));
  const out: EmaCycle[] = [];
  for (let y = Math.max(CYCLE_FIRST_YEAR, firstYear - CYCLE_LENGTH_YEARS + 1); y <= lastYear; y++) {
    if (!opensCycle(y)) continue;
    const start = `${y}-01-01`;
    const end = `${y + CYCLE_LENGTH_YEARS - 1}-12-31`;
    const to = lastDate < end ? lastDate : end;
    const win = valued.filter((d) => d.date >= start && d.date <= to);
    if (win.length === 0) continue;
    let deep = win[0]!;
    let deepDev = deep.close / (deep.ema as number) - 1;
    const counts = THRESHOLDS_PCT.map(() => 0);
    for (const d of win) {
      const dev = d.close / (d.ema as number) - 1;
      if (dev < deepDev) {
        deep = d;
        deepDev = dev;
      }
      THRESHOLDS_PCT.forEach((t, k) => {
        if (dev < -t / 100) counts[k]!++;
      });
    }
    out.push({
      label: monthLabel(deep.date),
      start,
      end,
      to,
      inProgress: lastDate < end,
      days: win.length,
      deepest: { date: deep.date, deviation: deepDev, close: deep.close, ema: deep.ema as number },
      daysBelow: counts,
    });
  }
  return out;
}

/** Everything the app stores for the 100/50 model, from the daily closes. */
export function computeEma10050(input: readonly EmaObservation[]): EmaResult {
  const rows = sortedCloses(input);
  if (rows.length === 0) throw new Error('no daily closes');
  const series = dailyOf(rows);
  const weeks = weeklyOf(rows);
  const lastWeek = weeks[weeks.length - 1];
  if (!lastWeek) throw new Error('no weekly close yet: the 100-week EMA needs at least one Sunday close');
  const stats = emaStatistics(series);
  const firstEma = series.find((d) => d.ema !== null)!;
  return {
    firstDate: rows[0]!.date,
    lastDate: rows[rows.length - 1]!.date,
    points: rows.length,
    firstEmaDate: firstEma.date,
    lastWeek: { date: lastWeek.date, ema: lastWeek.ema },
    stats,
    cycles: cycleTable(series),
  };
}
