/**
 * Glue between the 100/50 engine (ema10050.ts, pure) and the app (v0.6.0): which closes
 * it is computed on, the compact record block, the check that a stored block is usable,
 * the "now" block served by /api/status, and the daily series served by /api/ema10050
 * (recomputed from the stored closes and cached in memory until they change, so the
 * 200-record model.json history never carries a daily series).
 */

import { buildRefractionSample, staleDaysOf } from './refractionView.js';
import type { HeightStore } from './heightStore.js';
import {
  CYCLE_EVERY_YEARS,
  CYCLE_FIRST_YEAR,
  CYCLE_LENGTH_YEARS,
  EMA_ALPHA,
  EMA_SPAN_WEEKS,
  LOWER_FRACTION,
  SAMPLE_START,
  THRESHOLDS_PCT,
  computeEma10050,
  dailySeries,
  dayMs,
  lastWeekCloseBefore,
  liveEma,
  weekIndex,
  type EmaObservation,
} from './ema10050.js';
import type {
  ApiEma10050Series,
  DailyObservation,
  Ema10050Params,
  Ema10050Record,
  PriceSeriesKind,
  StatusEma10050,
} from './types.js';

/** Fewest daily closes the app computes the 100/50 values on. */
export const EMA10050_MIN_POINTS = 365;

export interface EmaSample {
  sample: EmaObservation[];
  priceSeries: PriceSeriesKind;
}

/**
 * The closes the 100/50 values are computed on — the Refraction / Trends rule: Coin
 * Metrics closes (Plan C's series) when buildRefractionSample picks them; otherwise the
 * app's own completed daily series (all of it: block heights play no part here). Null
 * when neither has EMA10050_MIN_POINTS closes.
 */
export function buildEmaSample(
  heightStore: HeightStore | undefined,
  canonical: () => readonly DailyObservation[],
): EmaSample | null {
  if (heightStore) {
    const built = buildRefractionSample(heightStore, canonical);
    if (built && built.priceSeries === 'coinmetrics' && built.sample.length >= EMA10050_MIN_POINTS) {
      return { sample: built.sample.map((o) => ({ date: o.date, usd: o.usd })), priceSeries: 'coinmetrics' };
    }
  }
  const canon = canonical().filter((o) => o.usd > 0);
  if (canon.length < EMA10050_MIN_POINTS) return null;
  return { sample: canon.map((o) => ({ date: o.date, usd: o.usd })), priceSeries: 'canonical' };
}

/** The fixed definitions, recorded with every block. */
export function emaParams(): Ema10050Params {
  return {
    spanWeeks: EMA_SPAN_WEEKS,
    alpha: EMA_ALPHA,
    lowerFraction: LOWER_FRACTION,
    weekClose: 'Sunday',
    thresholdsPct: [...THRESHOLDS_PCT],
    sampleStart: SAMPLE_START,
    cycle: { firstYear: CYCLE_FIRST_YEAR, everyYears: CYCLE_EVERY_YEARS, lengthYears: CYCLE_LENGTH_YEARS },
  };
}

/** The record block for a sample (throws on an engine failure; the job catches it). */
export function emaRecordOf(built: EmaSample): Ema10050Record {
  const started = Date.now();
  const r = computeEma10050(built.sample);
  return { params: emaParams(), ...r, priceSeries: built.priceSeries, fitMs: Date.now() - started };
}

// ---------------------------------------------------------------------------
// Validation of a stored block
// ---------------------------------------------------------------------------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isDate = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(dayMs(v));

function validPoint(p: unknown): boolean {
  const o = p as Record<string, unknown> | null;
  return !!o && typeof o === 'object' && isDate(o.date) && isNum(o.close) && o.close > 0 && isNum(o.ema) && o.ema > 0 &&
    isNum(o.lower) && isNum(o.deviation);
}

/**
 * A stored 100/50 block when it is complete enough to serve (dates, last close, weekly
 * basis, statistics and cycle rows well-formed), else null — a damaged or partial block
 * never reaches the API. A model.json written before v0.6.0 has none.
 */
export function validEmaRecord(rec: unknown): Ema10050Record | null {
  const r = rec as Partial<Ema10050Record> | null | undefined;
  if (!r || typeof r !== 'object') return null;
  if (!isDate(r.firstDate) || !isDate(r.lastDate) || !isDate(r.firstEmaDate) || r.firstDate > r.lastDate) return null;
  if (!r.lastWeek || !isDate(r.lastWeek.date) || !isNum(r.lastWeek.ema) || !(r.lastWeek.ema > 0)) return null;
  const st = r.stats;
  if (!st || typeof st !== 'object' || !validPoint(st.asOf) || st.asOf.date !== r.lastDate) return null;
  if (!st.sample || !isDate(st.sample.start) || !isNum(st.sample.days) || !(st.sample.days > 0)) return null;
  if (!isNum(st.pctAbove) || !isNum(st.pctBelow) || !isNum(st.above) || !isNum(st.below)) return null;
  if (!st.belowLower || !isNum(st.belowLower.count) || !Array.isArray(st.belowLower.dates)) return null;
  if (!st.furtherBelow || !isNum(st.furtherBelow.count) || !isNum(st.furtherBelow.pct)) return null;
  if (!Array.isArray(r.cycles)) return null;
  for (const c of r.cycles) {
    if (!c || typeof c.label !== 'string' || !isDate(c.start) || !isDate(c.end) || !isDate(c.to) || typeof c.inProgress !== 'boolean') return null;
    if (!c.deepest || !isDate(c.deepest.date) || !isNum(c.deepest.deviation)) return null;
    if (!Array.isArray(c.daysBelow) || c.daysBelow.length !== THRESHOLDS_PCT.length || !c.daysBelow.every(isNum)) return null;
  }
  if (r.priceSeries !== 'coinmetrics' && r.priceSeries !== 'canonical') return null;
  return r as Ema10050Record;
}

// ---------------------------------------------------------------------------
// "Now" (/api/status.ema10050)
// ---------------------------------------------------------------------------

/**
 * The last close's values and today's live value with the spot. The live value needs W
 * of the last Sunday strictly before today, which the record holds only when that
 * Sunday's week is its newest closed one; otherwise (or without a spot) it is null.
 */
export function emaStatus(rec: Ema10050Record, spotUsd: number | null, todayUtc: string, nowMs: number): StatusEma10050 | null {
  if (!isDate(todayUtc) || todayUtc < rec.lastDate) return null;
  const s = lastWeekCloseBefore(todayUtc);
  const basisOk = weekIndex(rec.lastWeek.date) === weekIndex(s) && rec.lastDate >= rec.lastWeek.date;
  const spot = spotUsd !== null && isNum(spotUsd) && spotUsd > 0 ? spotUsd : null;
  const emaNow = spot !== null && basisOk ? liveEma(spot, rec.lastWeek.ema) : null;
  return {
    date: todayUtc,
    lastClose: { ...rec.stats.asOf },
    staleDays: staleDaysOf(rec.lastDate, nowMs),
    spot,
    emaNow,
    lowerNow: emaNow === null ? null : emaNow * rec.params.lowerFraction,
    deviationNowPct: emaNow === null || spot === null ? null : (spot / emaNow - 1) * 100,
    priceSeries: rec.priceSeries,
  };
}

// ---------------------------------------------------------------------------
// The daily series (/api/ema10050), cached
// ---------------------------------------------------------------------------

interface SeriesCache {
  rec: Ema10050Record;
  key: string;
  payload: ApiEma10050Series;
}
let seriesCache: SeriesCache | null = null;

/** The closes a record was computed on, as they are stored now, through its last date. */
function sourceCloses(
  rec: Ema10050Record,
  heightStore: HeightStore | undefined,
  canonical: () => readonly DailyObservation[],
): { rows: EmaObservation[]; kind: PriceSeriesKind } {
  if (rec.priceSeries === 'coinmetrics' && heightStore) {
    const cm = heightStore.completedCloses().filter((o) => o.date <= rec.lastDate && o.usd > 0);
    if (cm.length > 0) return { rows: cm.map((o) => ({ date: o.date, usd: o.usd })), kind: 'coinmetrics' };
  }
  const canon = canonical().filter((o) => o.date <= rec.lastDate && o.usd > 0);
  return { rows: canon.map((o) => ({ date: o.date, usd: o.usd })), kind: 'canonical' };
}

/**
 * The daily series for the current record: the closes it was computed on (as stored
 * now) through its last date, with the live EMA of each day. Recomputed only when the
 * record or a fingerprint of those closes (count, last date, sum) changes.
 */
export function emaSeriesFor(
  rec: Ema10050Record,
  heightStore: HeightStore | undefined,
  canonical: () => readonly DailyObservation[],
): ApiEma10050Series | null {
  const { rows, kind } = sourceCloses(rec, heightStore, canonical);
  if (rows.length === 0) return null;
  let sum = 0;
  for (const r of rows) sum += r.usd;
  const key = `${kind}|${rows.length}|${rows[rows.length - 1]!.date}|${sum}`;
  if (seriesCache && seriesCache.rec === rec && seriesCache.key === key) return seriesCache.payload;
  const series = dailySeries(rows);
  const payload: ApiEma10050Series = {
    priceSeries: kind,
    start: series[0]!.date,
    end: series[series.length - 1]!.date,
    count: series.length,
    dates: series.map((d) => d.date),
    closes: series.map((d) => d.close),
    ema: series.map((d) => d.ema),
  };
  seriesCache = { rec, key, payload };
  return payload;
}

/** Test hook: drop the cached series. */
export function resetEmaSeriesCache(): void {
  seriesCache = null;
}
