// Dashboard 100/50 mode (v0.6.0).
//
// 1. The REAL APP_JS booted against a recording DOM and a routed fetch stub (the
//    harness of ui.trends.test.ts): tiles, the cycle table, the year-end table and the
//    three CSV exports following the legend chips, Values = Published not offered, the
//    disabled pill on an old model.json, and the four-mode switch matrix.
// 2. The REAL CHART_JS painting into a recording canvas: the two lines and the fill,
//    and the power-law frame untouched after a 100/50 round trip.

import { test } from "node:test";
import assert from "node:assert/strict";

import { REFRACTION_JS } from "./ui/refractionClient.js";
import { TRENDS_JS } from "./ui/trendsClient.js";
import { CHART_JS } from "./ui/chart.js";
import { APP_JS } from "./ui/app.js";
import { DASHBOARD_HTML } from "./ui/dashboard.js";
import { fitRefraction, type RefractionObservation } from "./refraction.js";
import { fitTrends } from "./trends.js";
import { apiTrendsBlock, buildTrendsStatus, liveTrendsStatus } from "./trendsView.js";
import { publishedModelBlock } from "./published.js";
import { publishedTrendParams, publishedTrendsBlock } from "./publishedView.js";
import { HISTORY_FIXTURE } from "./fixtures/history.js";
import { heightsFromSnapshot } from "./fixtures/heights.js";
import { dailySeries } from "./ema10050.js";
import { emaRecordOf, emaStatus } from "./ema10050View.js";
import type { TrendsRecord } from "./types.js";

const HEIGHTS = heightsFromSnapshot();
const H_BY_DATE = new Map(HEIGHTS.map((o) => [o.date, o.h] as [string, number]));
const SAMPLE: RefractionObservation[] = [];
for (const o of HISTORY_FIXTURE) {
  const h = H_BY_DATE.get(o.date);
  if (h !== undefined && h > 0) SAMPLE.push({ date: o.date, usd: o.usd, h });
}
const HEIGHTS_API = {
  start: (HEIGHTS[0] as { date: string }).date, end: (HEIGHTS[HEIGHTS.length - 1] as { date: string }).date,
  count: HEIGHTS.length, heights: HEIGHTS.map((o) => o.h), tip: null,
};
const TR_REC: TrendsRecord = { ...fitTrends(SAMPLE), priceSeries: "coinmetrics", fitMs: 20 };
const TR_API = JSON.parse(JSON.stringify(apiTrendsBlock(TR_REC)));
const RF_RECORD = (() => {
  const { recordLow: _a, stress: _b, ...f } = fitRefraction(SAMPLE);
  return { ...f, priceSeries: "coinmetrics", fitMs: 300 };
})();
// Saturday 2026-07-11, the day after the fixture's last close (Friday 2026-07-10)
const NOW_MS = Date.UTC(2026, 6, 11, 13, 0, 0);
const TODAY = "2026-07-11";
const SPOT = 63000;
const EMA_INPUT = HISTORY_FIXTURE.map((o) => ({ date: o.date, usd: o.usd }));
const EMA_REC = emaRecordOf({ sample: EMA_INPUT, priceSeries: "coinmetrics" });
const EMA_API_REC = JSON.parse(JSON.stringify(EMA_REC));
const EMA_ST = JSON.parse(JSON.stringify(emaStatus(EMA_REC, SPOT, TODAY, NOW_MS)));
const DS = dailySeries(EMA_INPUT);
const EMA_SERIES = { priceSeries: "coinmetrics", start: DS[0]!.date, end: DS[DS.length - 1]!.date, count: DS.length,
  dates: DS.map((d) => d.date), closes: DS.map((d) => d.close), ema: DS.map((d) => d.ema) };
const LAST = EMA_REC.lastDate; // 2026-07-10

type FakeEl = {
  id: string; textContent: string; innerHTML: string; value: string; checked: boolean; disabled: boolean;
  className: string; title: string; style: Record<string, string>; attrs: Record<string, string>;
  listeners: Record<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void; getAttribute(k: string): string | null; removeAttribute(k: string): void;
  addEventListener(t: string, h: (ev: unknown) => void): void;
};
function makeEl(id: string): FakeEl {
  const el: FakeEl = {
    id, textContent: "", innerHTML: "", value: "", checked: false, disabled: false, className: "", title: "",
    style: {}, attrs: {}, listeners: {},
    setAttribute(k, v) { el.attrs[k] = String(v); },
    getAttribute(k) { return k in el.attrs ? (el.attrs[k] as string) : null; },
    removeAttribute(k) { delete el.attrs[k]; if (k === "title") el.title = ""; },
    addEventListener(t, h) { (el.listeners[t] ??= []).push(h); },
  };
  const extra = el as unknown as Record<string, unknown>;
  extra.classList = { add() {}, remove() {}, contains() { return false; } };
  extra.appendChild = () => {};
  extra.querySelectorAll = () => [];
  return el;
}

const PL_MODEL = {
  fittedAt: "2026-07-12T09:30:00.000Z", epochDate: "2009-01-03", a: -16.27, n: 5.62, r2: 0.96, sigma: 0.3,
  bandMode: "fullSample",
  bandOffsets: { p0001: -1.2, p005: -0.9, p025: -0.6, p10: -0.45, p165: -0.3, p25: -0.2, p50: 0, p75: 0.2, p835: 0.3, p90: 0.45, p975: 0.6, p995: 0.9, p9999: 1.2 },
  sample: { start: RF_RECORD.dataStart, end: RF_RECORD.dataEnd, count: RF_RECORD.points, includesProvisionalSpot: false },
  projection: { endYear: 2045, cautionAfterYear: 2040 },
  falsifiability: { exponentInRange: true, r2Healthy: true, aboveFloor: true },
  milestones: { crossings: [], janFirstValues: [] }, history: [],
};
const PRICE_ROWS: Array<[string, number, number]> = SAMPLE.map((o) => [o.date, o.usd, 0] as [string, number, number]);
const PUB_TRENDS = JSON.parse(JSON.stringify(publishedTrendsBlock(TR_REC.anchor)));
const PUB_BLOCK = { ...publishedModelBlock(), trends: PUB_TRENDS };
const ST_LIVE = liveTrendsStatus(TR_REC, TODAY)!;
const ST_PUB = buildTrendsStatus(publishedTrendParams(), TR_REC.anchor, TODAY)!;

interface BootOpts { model?: string; fitSource?: string; trends?: boolean; pubTrends?: boolean; ema?: boolean; emaSeries?: boolean; holdings?: unknown; events?: unknown[]; prefs?: Record<string, string> }
interface Boot {
  el(id: string): FakeEl; puts: unknown[]; app: Record<string, unknown>; settings: Record<string, unknown>;
  store: Record<string, string>; flush(): Promise<void>; downloads: Array<{ name: string; text: string }>;
}
async function boot(opts: BootOpts): Promise<Boot> {
  const els = new Map<string, FakeEl>();
  const el = (id: string): FakeEl => { let e = els.get(id); if (!e) { e = makeEl(id); els.set(id, e); } return e; };
  const settings: Record<string, unknown> = {
    refitIntervalHours: 12, spotPollMinutes: 5, projectionEndYear: 2045, bandMode: "fullSample",
    model: opts.model ?? "ema10050", sourceMode: "auto", enabledSources: {}, holdings: opts.holdings ?? { enabled: false, globalBtc: 0, perYear: {} },
    fitSource: opts.fitSource ?? "live",
  };
  const withTr = opts.trends !== false;
  const pub = withTr && opts.pubTrends !== false ? PUB_BLOCK : { ...publishedModelBlock() };
  const withEma = opts.ema !== false;
  const model = { ...PL_MODEL, refraction: RF_RECORD, ...(withTr ? { trends: TR_API } : {}), ...(withEma ? { ema10050: EMA_API_REC } : {}), published: pub };
  const status = {
    version: "0.5.0", initialSyncDone: true, spot: { usd: SPOT, at: new Date(NOW_MS).toISOString(), stale: false, quorum: 3 },
    model: { fittedAt: PL_MODEL.fittedAt, a: PL_MODEL.a, n: PL_MODEL.n, A: 1e-16, r2: 0.96, sigma: 0.3, points: 5806 },
    fairValueNow: 150000, deviationPct: -58, currentQuantile: 9.7, nextRefitAt: null, refitIntervalHours: 12, sources: [],
    ...(withTr ? { trends: ST_LIVE } : {}),
    ...(withEma ? { ema10050: EMA_ST } : {}),
    published: { powerLaw: { fairValueNow: 150000, deviationPct: -58 }, ...(withTr ? { trends: ST_PUB } : {}) },
  };
  const puts: unknown[] = [];
  const downloads: Array<{ name: string; text: string }> = [];
  const reply = (st: number, body: unknown) => Promise.resolve({ ok: st < 400, status: st, json: () => Promise.resolve(body) });
  const fetchStub = (url: string, init?: { method?: string; body?: string }): Promise<unknown> => {
    const path = url.split("?")[0] as string;
    if (init && init.method === "PUT" && path === "/api/settings") {
      const patch = JSON.parse(init.body || "{}") as Record<string, unknown>;
      puts.push(patch);
      Object.assign(settings, patch);
      return reply(200, { ok: true, data: { ...settings } });
    }
    switch (path) {
      case "/api/settings": return reply(200, { ok: true, data: { ...settings } });
      case "/api/status": return reply(200, { ok: true, data: status });
      case "/api/model": return reply(200, { ok: true, data: model });
      case "/api/prices": return reply(200, { ok: true, data: { points: PRICE_ROWS } });
      case "/api/heights": return reply(200, { ok: true, data: HEIGHTS_API });
      case "/api/ema10050": return withEma && opts.emaSeries !== false ? reply(200, { ok: true, data: EMA_SERIES }) : reply(404, { ok: false, error: "100/50 model not computed yet" });
      case "/api/events": return reply(200, { ok: true, data: opts.events ?? [] });
      case "/api/job": return reply(200, { ok: true, data: { current: null, last: null } });
      default: return reply(404, { ok: false, error: "nope" });
    }
  };
  const store: Record<string, string> = { ...(opts.prefs ?? {}) };
  const noop = (): void => {};
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(NOW_MS); else super(...(a as [number])); }
    static override now(): number { return NOW_MS; }
  }
  class FakeBlob { parts: string[]; constructor(parts: string[]) { this.parts = parts; } }
  const anchors: FakeEl[] = [];
  const windowStub: Record<string, unknown> = {
    localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: noop },
    addEventListener: noop, removeEventListener: noop, innerWidth: 1440, innerHeight: 900,
  };
  const documentStub: Record<string, unknown> = {
    readyState: "complete", hidden: false, getElementById: el, querySelectorAll: () => [],
    createElement: () => { const a = makeEl("") as FakeEl & { click?: () => void; href?: string; download?: string; parentNode?: unknown }; anchors.push(a); a.click = () => { downloads.push({ name: String(a.download), text: blobs.get(String(a.href)) ?? "" }); }; return a; },
    addEventListener: noop, removeEventListener: noop, documentElement: { clientWidth: 1440, clientHeight: 900 },
    body: { appendChild: noop },
  };
  const blobs = new Map<string, string>();
  let nUrl = 0;
  const URLStub = { createObjectURL: (b: FakeBlob) => { const u = "blob:" + (++nUrl); blobs.set(u, b.parts.join("")); return u; }, revokeObjectURL: noop };
  const factory = new Function("window", "document", "fetch", "setInterval", "clearInterval", "setTimeout", "clearTimeout", "requestAnimationFrame", "Date", "Blob", "URL", APP_JS) as (...a: unknown[]) => void;
  factory(windowStub, documentStub, fetchStub, () => 1, noop, (fn: () => void) => { fn(); return 0; }, noop, () => 0, FixedDate, FakeBlob, URLStub);
  const flush = async (): Promise<void> => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
  await flush();
  return { el, puts, app: windowStub.PLApp as Record<string, unknown>, settings, store, flush, downloads };
}
const modeOf = (b: Boot): string => (b.app.mode as () => string)();
const valuesOf = (b: Boot): string => (b.app.values as () => string)();
const click = (b: Boot, id: string): void => { for (const h of b.el(id).listeners.click ?? []) h({}); };
const shown = (b: Boot, id: string): boolean => b.el(id).style.display !== "none";
const rowsOf = (b: Boot, id: string): string[] => b.el(id).innerHTML.split("</tr>").filter((r) => r.includes("<t"));
const headOf = (b: Boot, id: string): string => [...b.el(id).innerHTML.matchAll(/<th[^>]*>([^<]*)/g)].map((m) => m[1]).join("|");
const help = (b: Boot, k: string): string => { const v = (b.app.help as (k: string) => string | string[])(k); return Array.isArray(v) ? v.join(" ") : String(v); };
const csvOf = (b: Boot, i = -1): { name: string; lines: string[] } => {
  const d = b.downloads.at(i)!;
  assert.equal(d.text.charCodeAt(0), 0xfeff, "BOM");
  return { name: d.name, lines: d.text.slice(1).split("\r\n") };
};

const MODES = ["powerLaw", "refraction", "trends", "ema10050"];
const TR_ONLY = ["trQtyCtl", "trLegendMain", "trReadouts", "trStatsCard", "trProjCard", "chartTitleTr"];
const EMA_ONLY = ["emaReadouts", "emaLegendMain", "emaCyclesCard", "chartTitleEma"];
const NOT_ALT = ["roMain", "moreBandsToggle", "milestonesCard", "chartTitleMain"];
const NOT_TR = ["tgBands", "tgOsc", "yearTableCard", "oscWrap"];
function assertLayout(b: Boot, mode: string, what: string): void {
  const tr = mode === "trends", ema = mode === "ema10050";
  for (const id of TR_ONLY) assert.equal(shown(b, id), tr, what + ": " + id);
  for (const id of EMA_ONLY) assert.equal(shown(b, id), ema, what + ": " + id);
  for (const id of NOT_ALT) assert.equal(shown(b, id), !tr && !ema, what + ": " + id);
  for (const id of NOT_TR) assert.equal(shown(b, id), !tr, what + ": " + id);
  assert.equal(shown(b, "plLegendMain"), mode === "powerLaw", what + ": plLegendMain");
  assert.equal(shown(b, "rfLegendMain"), mode === "refraction", what + ": rfLegendMain");
  assert.equal(shown(b, "pctTableCard"), mode === "refraction", what + ": pctTableCard");
  assert.equal(shown(b, "ytEmaNote"), ema, what + ": ytEmaNote");
  if (mode !== "refraction") assert.equal(shown(b, "rfExtraReadouts"), false, what + ": rfExtraReadouts");
  for (const p of MODES) assert.equal(b.el("model_" + p).getAttribute("aria-pressed"), p === mode ? "true" : "false", what + ": pill " + p);
  // in the 100/50 view Published is never offered (and never active)
  if (ema) {
    assert.equal(b.el("values_published").disabled, true, what + ": Published disabled");
    assert.match(b.el("values_published").title, /^The 100\/50 model has no published values/);
    assert.equal(valuesOf(b), "live", what + ": values");
    assert.equal(shown(b, "pubChip"), false, what + ": pubChip");
  }
}

// ===========================================================================
//  1. App
// ===========================================================================

test("100/50: tiles show the last close's values (his figures) with the live spot in the sub-lines", async () => {
  const b = await boot({});
  assert.equal(modeOf(b), "ema10050");
  assertLayout(b, "ema10050", "boot");
  const a = EMA_REC.stats.asOf, st = EMA_REC.stats;
  const usd = (v: number): string => "$" + Math.round(v).toLocaleString("en-US");
  assert.equal(b.el("ema_line").textContent, usd(a.ema));
  assert.equal(b.el("ema_line_sub").textContent, "at the " + LAST + " close · live today " + usd(EMA_ST.emaNow));
  assert.equal(b.el("ema_half").textContent, usd(a.lower));
  assert.equal(b.el("ema_close").textContent, usd(a.close));
  assert.equal(b.el("ema_close_sub").textContent, LAST + " · Coin Metrics closes");
  assert.equal(b.el("ema_dev").textContent, (a.deviation * 100).toFixed(1) + "%");
  assert.equal(b.el("ema_dev").className, "ro-v neg");
  assert.equal(b.el("ema_dev_sub").textContent, "last close vs EMA · live spot " + EMA_ST.deviationNowPct.toFixed(1) + "%");
  assert.equal(b.el("ema_share").textContent, st.pctAbove.toFixed(1) + "% / " + st.pctBelow.toFixed(1) + "%");
  assert.equal(b.el("ema_share_sub").textContent, "of " + st.sample.days.toLocaleString("en-US") + " daily closes, 2013-12-01 to " + LAST);
  assert.equal(b.el("ema_further").textContent, String(st.furtherBelow.count));
  assert.equal(b.el("ema_belowHalf").textContent, String(st.belowLower.count));
  assert.equal(b.el("ema_belowHalf_sub").textContent, "daily close: " + st.belowLower.dates.join(", "));
  assert.equal(b.el("bandModeNote").textContent, "100/50 (Plan C) · Coin Metrics closes · through " + LAST);
  // without a live EMA (no status block) the sub-lines say only what the last close says
  assert.equal(EMA_ST.lastClose.date, LAST);
});

test("100/50: the cycle lows table, the in-progress row marked", async () => {
  const b = await boot({});
  const rows = rowsOf(b, "emaCyclesRows");
  assert.equal(rows.length, EMA_REC.cycles.length);
  assert.equal(headOf(b, "emaCyclesHead"), "Cycle low|Deepest close|Date|&gt;20%|&gt;30%|&gt;40%|&gt;50%");
  EMA_REC.cycles.forEach((c, i) => {
    const r = rows[i]!;
    assert.ok(r.includes(c.label) && r.includes(c.deepest.date) && r.includes((c.deepest.deviation * 100).toFixed(1) + "%"), r);
    for (const n of c.daysBelow) assert.ok(r.includes("<td>" + n + "</td>"), r);
    assert.equal(r.includes("in progress"), c.inProgress, c.label);
  });
  assert.ok(rows.at(-1)!.includes('class="ema-prog"') && rows.at(-1)!.includes("2026-27, to " + LAST));
  assert.match(b.el("emaCyclesFoot").textContent, /In-sample history through 2026-07-10 \(Coin Metrics closes\), not a forecast\. Not financial advice\./);
});

test("100/50: year-end table and its CSV follow the chips, low to high, past and current years only", async () => {
  const b = await boot({});
  assert.equal(headOf(b, "ytHeadEmaPrice"), "Year|Actual close|50% below|100-week EMA");
  assert.equal(shown(b, "ytHeadEmaPrice"), true);
  for (const id of ["ytHeadPrice", "ytHeadRfPrice", "ytHeadPubPrice", "ytHeadEmaHoldings"]) assert.equal(shown(b, id), false, id);
  const rows = rowsOf(b, "yearTableRows");
  assert.equal(rows.length, 2026 - 2010 + 1, "2010..2026, no projections");
  assert.ok(rows[0]!.includes("<td>2010</td>") && rows.at(-1)!.includes("<td>2026</td>"));
  click(b, "ytExportBtn");
  let c = csvOf(b);
  assert.equal(c.name, "btc-100-50-year-end_" + LAST + ".csv");
  assert.equal(c.lines[0], "Year,Actual close,50% below,100-week EMA");
  assert.equal(c.lines.length, 18);
  const i2022 = DS.findIndex((d) => d.date === "2022-12-31");
  const d22 = DS[i2022]!;
  assert.equal(c.lines.find((l) => l.startsWith("2022,")), "2022," + d22.close.toFixed(2) + "," + (d22.ema! * 0.5).toFixed(2) + "," + d22.ema!.toFixed(2));
  assert.equal(c.lines.at(-1), "2026," + EMA_REC.stats.asOf.close.toFixed(2) + "," + EMA_REC.stats.asOf.lower.toFixed(2) + "," + EMA_REC.stats.asOf.ema.toFixed(2), "the year in progress at its last close");
  for (const l of c.lines.slice(1)) for (const v of l.split(",").slice(1)) assert.match(v, /^\d+\.\d\d$/, l);
  // the EMA chip off: the column leaves the table and the CSV at once
  click(b, "lg_emaLine"); await b.flush();
  assert.equal(b.el("lg_emaLine").getAttribute("aria-pressed"), "false");
  assert.equal(headOf(b, "ytHeadEmaPrice"), "Year|Actual close|50% below");
  click(b, "ytExportBtn");
  assert.equal(csvOf(b).lines[0], "Year,Actual close,50% below");
  click(b, "lg_emaHalf"); await b.flush();
  assert.equal(headOf(b, "ytHeadEmaPrice"), "Year|Actual close");
  click(b, "ytExportBtn");
  c = csvOf(b);
  assert.equal(c.lines[0], "Year,Actual close");
  assert.equal(c.lines[1]!.split(",").length, 2);
  // remembered on this device, never written to the server
  assert.deepEqual(JSON.parse(b.store["bpl.emaprefs.v1"]!).lines, { emaLine: false, emaHalf: false });
  assert.equal(b.puts.length, 0);
  // the 100/50 chips never touch the other modes' columns
  const p = await boot({ model: "powerLaw", prefs: { "bpl.emaprefs.v1": b.store["bpl.emaprefs.v1"]! } });
  assert.equal(headOf(p, "ytHeadPrice"), "Year|Actual close|2.5%|16.5%|Trend|83.5%|97.5%");
});

test("100/50: My holdings mode multiplies every column and the CSV says 'value'", async () => {
  const b = await boot({ holdings: { enabled: true, globalBtc: 0.5, perYear: { "2022": 2 } } });
  assert.equal(shown(b, "ytHeadEmaHoldings"), true);
  assert.equal(headOf(b, "ytHeadEmaHoldings"), "Year|BTC|Actual value|50% below|100-week EMA");
  click(b, "ytExportBtn");
  const c = csvOf(b);
  assert.equal(c.lines[0], "Year,BTC held,Actual value,50% below value,100-week EMA value");
  const d22 = DS.find((d) => d.date === "2022-12-31")!;
  assert.equal(c.lines.find((l) => l.startsWith("2022,")), "2022,2," + (d22.close * 2).toFixed(2) + "," + (d22.ema! * 0.5 * 2).toFixed(2) + "," + (d22.ema! * 2).toFixed(2));
  assert.ok(c.lines.find((l) => l.startsWith("2021,"))!.startsWith("2021,0.5,"));
  // tint: green at or above the EMA
  const r22 = rowsOf(b, "yearTableRows").find((r) => r.includes("<td>2022</td>"))!;
  assert.ok(r22.includes(d22.close >= d22.ema! ? "yt-hi" : "yt-lo"), r22);
});

test("100/50: cycle and daily CSV exports (names, columns, the daily one follows the chips)", async () => {
  const b = await boot({});
  click(b, "emaCyclesCsvBtn");
  let c = csvOf(b);
  assert.equal(c.name, "btc-100-50-cycles_" + LAST + ".csv");
  assert.equal(c.lines[0], "Cycle low,Window start,Window end,Counted to,In progress,Deepest close vs EMA (%),Date of the low,Close that day,100-week EMA that day," +
    "Days below EMA by more than 20%,Days below EMA by more than 30%,Days below EMA by more than 40%,Days below EMA by more than 50%,Daily closes in window");
  assert.equal(c.lines.length, EMA_REC.cycles.length + 1);
  const k = EMA_REC.cycles[0]!;
  assert.equal(c.lines[1], [k.label, k.start, k.end, k.to, "no", (k.deepest.deviation * 100).toFixed(2), k.deepest.date, k.deepest.close.toFixed(2), k.deepest.ema.toFixed(2), ...k.daysBelow, k.days].join(","));
  assert.ok(c.lines.at(-1)!.includes(",2026-07-10,yes,"));
  click(b, "emaDailyCsvBtn");
  c = csvOf(b);
  assert.equal(c.name, "btc-100-50-daily_" + LAST + ".csv");
  assert.equal(c.lines[0], "Date,Close,50% below,100-week EMA,vs 100-week EMA (%)");
  assert.equal(c.lines.length, DS.length + 1);
  assert.equal(c.lines[1], DS[0]!.date + "," + DS[0]!.close.toFixed(2) + ",,,", "before the first weekly close: empty cells");
  const l = DS.at(-1)!;
  assert.equal(c.lines.at(-1), [l.date, l.close.toFixed(2), (l.ema! / 2).toFixed(2), l.ema!.toFixed(2), ((l.close / l.ema! - 1) * 100).toFixed(2)].join(","));
  click(b, "lg_emaHalf"); await b.flush();
  click(b, "emaDailyCsvBtn");
  assert.equal(csvOf(b).lines[0], "Date,Close,100-week EMA,vs 100-week EMA (%)");
  assert.ok(!/NaN|Infinity|undefined/.test(b.downloads.map((d) => d.text).join("")));
});

test("100/50 with Values = Published saved: Published is not offered here, and switching modes never breaks the page", async () => {
  const b = await boot({ fitSource: "published" });
  assert.equal(modeOf(b), "ema10050");
  assertLayout(b, "ema10050", "published boot");
  assert.equal(b.el("values_live").getAttribute("aria-pressed"), "true");
  assert.ok(help(b, "valuesSwitch").includes("100/50: The 100/50 model has no published values"));
  assert.match(b.el("err_fitSource").textContent, /^The 100\/50 model has no published values - it shows the live computation/);
  // clicking the disabled pill does nothing
  click(b, "values_published"); await b.flush();
  assert.equal(b.puts.length, 0);
  // the saved choice still applies to the other models, both ways round
  for (const m of ["powerLaw", "refraction", "trends", "ema10050", "trends", "powerLaw", "ema10050"]) {
    click(b, "model_" + m); await b.flush();
    assert.equal(modeOf(b), m);
    assert.equal(valuesOf(b), m === "ema10050" ? "live" : "published", m);
    assertLayout(b, m, "published -> " + m);
    if (m === "powerLaw") assert.match(b.el("bandModeNote").textContent, /^Power law · published trend/);
  }
  assert.equal(b.settings.fitSource, "published", "never rewritten");
  click(b, "model_powerLaw"); await b.flush();
  assert.equal(b.el("err_fitSource").textContent, "", "no note where Published applies");
});

test("mode-switch matrix: every path between the four modes and both values shows only the active mode's parts", async () => {
  for (const start of MODES) {
    for (const fitSource of ["live", "published"]) {
      const b = await boot({ model: start, fitSource });
      assertLayout(b, start, "boot " + start + "/" + fitSource);
      for (const target of MODES) {
        for (const target2 of MODES) {
          click(b, "model_" + target); await b.flush();
          assertLayout(b, target, start + "/" + fitSource + " -> " + target);
          click(b, "model_" + target2); await b.flush();
          assertLayout(b, target2, start + "/" + fitSource + " -> " + target + " -> " + target2);
        }
      }
      assert.equal(b.settings.fitSource, fitSource);
    }
  }
});

test("leaving 100/50 restores the other pages exactly", async () => {
  const IDS = ["ro_fairValue", "ro_deviation", "ro_quantile", "ro_n", "ro_A", "ro_r2", "ro_sigma", "bandModeNote", "ms_2030", "tr_close", "tr_v_trPc"];
  const snap = (b: Boot): string => JSON.stringify([IDS.map((id) => b.el(id).textContent), b.el("yearTableRows").innerHTML, b.el("ytHeadPrice").innerHTML,
    b.el("pctTableRows").innerHTML, b.el("trStatsRows").innerHTML, ["tgBands", "values_published"].map((id) => b.el(id).disabled), b.el("tgBands").className]);
  for (const model of ["powerLaw", "refraction", "trends"]) {
    for (const fitSource of ["live", "published"]) {
      const b = await boot({ model, fitSource });
      const before = snap(b);
      click(b, "model_ema10050"); await b.flush();
      assert.equal(modeOf(b), "ema10050");
      click(b, "model_" + model); await b.flush();
      assert.equal(snap(b), before, model + "/" + fitSource);
      const without = await boot({ model, fitSource, ema: false });
      assert.equal(snap(without), before, model + "/" + fitSource + ": the 100/50 block changed the page");
    }
  }
});

test("Band fill in 100/50 switches the EMA fill (its own pref), not the power-law one", async () => {
  const b = await boot({});
  assert.equal(b.el("tgBands").getAttribute("aria-pressed"), "true", "fill on by default, as on his chart");
  click(b, "tgBands"); await b.flush();
  assert.equal(b.el("tgBands").getAttribute("aria-pressed"), "false");
  assert.equal(JSON.parse(b.store["bpl.emaprefs.v1"]!).fill, false);
  assert.equal(b.store["bpl.prefs.v1"] === undefined || JSON.parse(b.store["bpl.prefs.v1"]!).bandFill === false, true);
  click(b, "model_powerLaw"); await b.flush();
  assert.equal(b.el("tgBands").getAttribute("aria-pressed"), "false", "the power-law fill is off by default");
});

test("old model.json without the block: the pill is disabled with the reason; the page stays on the power law", async () => {
  const b = await boot({ ema: false });
  assert.equal(modeOf(b), "powerLaw");
  assertLayout(b, "powerLaw", "old record");
  assert.equal(b.el("model_ema10050").disabled, true);
  assert.match(b.el("model_ema10050").title, /^Not available yet: the 100\/50 model appears after the next model update/);
  assert.equal(shown(b, "emaNotReadyChip"), true);
  assert.equal(b.el("emaNotReadyChip").textContent, "100/50: available after the next refit");
  assert.equal(b.el("err_model").textContent, "The 100/50 model is not available yet - the page shows the power law until it is.");
  assert.ok(help(b, "modelSwitch").includes("100/50: Not available yet"));
  click(b, "model_ema10050"); await b.flush();
  assert.equal(b.puts.length, 0, "a disabled pill writes nothing");
  const f = await boot({ ema: false, events: [{ at: "2026-07-12T09:29:00.000Z", kind: "refit", msg: "100/50 model failed (100/50 omitted): boom" }] });
  assert.match(f.el("model_ema10050").title, /could not compute the 100\/50 model/);
  const s = await boot({ emaSeries: false });
  assert.equal(modeOf(s), "powerLaw");
  assert.match(s.el("model_ema10050").title, /^The 100\/50 daily series could not be loaded/);
  assert.equal(s.el("emaNotReadyChip").textContent, "100/50: loading");
  const p = await boot({ ema: false, model: "powerLaw" });
  assert.equal(shown(p, "emaNotReadyChip"), false);
});

test("settings, help and explainer: the definition, the two choices, in-sample, credit, not advice", async () => {
  assert.ok(DASHBOARD_HTML.includes('<option value="ema10050">100/50 (Plan C)</option>'));
  for (const p of ["Bitcoin 100/50 Model by Plan C (@TheRealPlanC)", "not affiliated with him", "each Sunday's daily close (UTC)", "2/101", "99/101",
    "exactly half of the red one", "in-sample history, not a forecast", "1 December 2013", "18 November to 5 December 2013",
    "2014-15, 2018-19, 2022-23, 2026-27, then 2030-31", "there are no projections", "Source: Plan C (@TheRealPlanC), 2026-12-18", "not financial advice"]) {
    assert.ok(DASHBOARD_HTML.includes(p), "explainer lacks: " + p);
  }
  const b = await boot({});
  assert.equal(b.el("cfg_model").value, "ema10050");
  assert.match(help(b, "yearEndTable"), /past and current years only/);
  assert.match(help(b, "yearEndTable"), /no projection rows/);
  assert.match(help(b, "bandMode"), /100\/50 model has no bands/);
  assert.match(help(b, "emaShare"), /1 December 2013/);
  // the 50% line's record comes from the live statistics, the Plan C figure only as a dated quote
  const bl = EMA_REC.stats.belowLower;
  assert.ok(bl.count >= 1, "fixture has a close below the 50% line");
  assert.match(help(b, "emaHalf"), new RegExp("to the last close \\(" + LAST + "\\)"));
  for (const d of bl.dates) assert.ok(help(b, "emaHalf").includes(d), "emaHalf help lacks " + d);
  assert.ok(!help(b, "emaHalf").includes("14 January 2015"));
  assert.match(help(b, "emaFurther"), /in his 2026-12-18 post, on the 2026-12-17 close/);
  assert.match(help(b, "emaCycles"), /in-sample history/);
  assert.match(help(b, "modelSwitch"), /four views/);
  assert.equal(shown(b, "explainPanelEma"), false);
  click(b, "explainToggle"); await b.flush();
  assert.equal(shown(b, "explainPanelEma"), true);
  assert.equal(shown(b, "explainPanel"), false);
  click(b, "model_trends"); await b.flush();
  assert.equal(shown(b, "explainPanelEma"), false);
  assert.equal(shown(b, "explainPanelTr"), true);
  // Plan C's published figures are nowhere in the client
  for (const n of ["76,024", "76024", "38012", "44877", "73.5", "4,765"]) assert.ok(!APP_JS.includes(n) && !CHART_JS.includes(n), "client carries " + n);
});

// ===========================================================================
//  2. Chart
// ===========================================================================

function recCtx(): { proxy: Record<string, unknown>; seq: Array<{ k: string; n: string; v: unknown }> } {
  const seq: Array<{ k: string; n: string; v: unknown }> = [];
  const store: Record<string, unknown> = {};
  const proxy = new Proxy(store, {
    get(_t, p) {
      if (typeof p === "symbol") return undefined;
      if (Object.prototype.hasOwnProperty.call(store, p)) return store[p];
      return (...a: unknown[]) => { seq.push({ k: "call", n: p, v: a }); return undefined; };
    },
    set(_t, p, v) { if (typeof p === "string") { store[p] = v; seq.push({ k: "set", n: p, v }); } return true; },
  });
  return { proxy, seq };
}
function strokesIn(seq: Array<{ k: string; n: string; v: unknown }>, colors: string[]): number {
  let cur = ""; let n = 0;
  for (const e of seq) {
    if (e.k === "set" && e.n === "strokeStyle") cur = String(e.v);
    else if (e.k === "call" && e.n === "stroke" && colors.includes(cur)) n++;
  }
  return n;
}
type Chart = Record<string, (x?: unknown) => void>;
function paint(setup: (c: Chart) => void): { main: Array<{ k: string; n: string; v: unknown }>; osc: Array<{ k: string; n: string; v: unknown }> } {
  const main = recCtx(); const osc = recCtx();
  const canvas = (w: number, h: number, ctx: unknown) => ({ clientWidth: w, clientHeight: h, width: 0, height: 0, style: {}, getContext: () => ctx, addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }) });
  const win: Record<string, unknown> = { devicePixelRatio: 1, requestAnimationFrame: (cb: () => void) => { cb(); return 1; }, addEventListener() {} };
  (new Function("window", "ResizeObserver", "Date", CHART_JS) as (w: unknown, r: unknown, d: unknown) => void)(win, undefined, FixedDateC);
  const c = win.PLChart as Chart;
  c.mount!({ canvas: canvas(900, 460, main.proxy), osc: canvas(900, 126, osc.proxy), tip: { style: {}, innerHTML: "" }, wrap: { clientWidth: 900, clientHeight: 460 }, oscWrap: { clientWidth: 900, clientHeight: 126, offsetParent: {} } });
  c.setModel!({ ...PL_MODEL, refraction: RF_RECORD });
  c.setPrices!({ points: PRICE_ROWS });
  c.setHeights!(HEIGHTS_API);
  setup(c);
  main.seq.length = 0; osc.seq.length = 0;
  c.redraw!();
  return { main: main.seq, osc: osc.seq };
}
class FixedDateC extends Date {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW_MS); else super(...(a as [number])); }
  static override now(): number { return NOW_MS; }
}
const PL_BAND_COLORS = ["#E91E63", "#AB47BC", "#F44336", "#FF9800", "#03A9F4", "#26A69A", "#9E9E9E"];
const texts = (seq: Array<{ k: string; n: string; v: unknown }>): string[] => seq.filter((e) => e.k === "call" && e.n === "fillText").map((e) => String((e.v as unknown[])[0]));

test("chart: 100/50 draws the EMA (red), the 50% line (blue), one fill between them, the close; no bands or hatch", () => {
  const { main, osc } = paint((c) => { c.setEma!(EMA_SERIES); c.setMode!("ema10050"); });
  assert.equal(strokesIn(main, ["#ef4444"]), 1, "EMA");
  assert.equal(strokesIn(main, ["#3b82f6"]), 1, "50% below");
  assert.equal(strokesIn(main, ["#42A04C"]), 1, "the close");
  assert.equal(strokesIn(main, PL_BAND_COLORS), 0);
  assert.equal(main.filter((e) => e.k === "call" && e.n === "fill").length, 1, "one fill");
  assert.ok(!texts(main).some((t) => t.includes("validity")), "no hatch");
  // the x axis ends months after the last close, not at the projection end year
  assert.ok(!texts(main).some((t) => /^20(3|4)\d$/.test(t)), "no 2030s ticks: " + texts(main).join(","));
  // oscillator guides at -20..-50 %, the base labelled EMA
  for (const g of ["EMA", "-20%", "-30%", "-40%", "-50%"]) assert.ok(texts(osc).includes(g), "osc guide " + g + ": " + texts(osc).join(","));
  // chips and the fill pref
  const off = paint((c) => { c.setPrefs!({ emaLines: { emaHalf: false }, emaFill: false }); c.setEma!(EMA_SERIES); c.setMode!("ema10050"); });
  assert.equal(strokesIn(off.main, ["#3b82f6"]), 0);
  assert.equal(strokesIn(off.main, ["#ef4444"]), 1);
  assert.equal(off.main.filter((e) => e.k === "call" && e.n === "fill").length, 0);
});

test("chart: without the series the power law stays; leaving 100/50 restores the power-law frame exactly", () => {
  const pl = JSON.stringify(paint(() => {}).main);
  assert.equal(JSON.stringify(paint((c) => { c.setEma!(null); c.setMode!("ema10050"); }).main), pl, "no series: power law");
  const rt = JSON.stringify(paint((c) => { c.setEma!(EMA_SERIES); c.setMode!("ema10050"); c.redraw!(); c.setMode!("powerLaw"); c.setEma!(null); }).main);
  assert.equal(rt, pl, "the power-law frame differs after a 100/50 round trip");
  assert.ok(texts(paint(() => {}).main).some((t) => /^204\d$/.test(t)), "the power law still runs to the 2040s");
});

test("chart: the log y axis keeps at least three labels on the 100/50 view's short ranges", () => {
  const yLabels = (seq: Array<{ k: string; n: string; v: unknown }>): string[] => texts(seq).filter((t) => t.startsWith("$"));
  for (const preset of ["6m", "1y", "4y", "full"]) {
    for (const yMode of ["log", "linear"]) {
      const { main } = paint((c) => { c.setPrefs!({ yMode }); c.setEma!(EMA_SERIES); c.setMode!("ema10050"); c.setPreset!(preset); });
      const ys = yLabels(main);
      assert.ok(ys.length >= 3, preset + " " + yMode + ": " + ys.join(","));
      assert.equal(new Set(ys).size, ys.length, preset + " " + yMode + " duplicate labels: " + ys.join(","));
    }
  }
  // ranges that already have three or more labels keep exactly the decade and 3x ticks
  const { main } = paint((c) => { c.setPrefs!({ yMode: "log" }); c.setPreset!("full"); });
  const pl = yLabels(main);
  assert.ok(pl.length >= 3);
  for (const t of pl) assert.match(t, /^\$(1|3)(0*|0*K|0*M|0*B|0*T|\.00)$|^\$(1|3)0*,000$/, "power-law full range: " + pl.join(","));
});

// v0.6.1: the Refraction view says which version of Plan C's model it implements
// (his 2026-11-24 specification) and that his later Percentile Model chart differs;
// the label is Refraction-only and never left behind after a mode switch.
const RF_SPEC = "Plan C's 2026-11-24 specification";
const RF_SPEC_P = [
  "Which version: the lines here follow Plan C's 2026-11-24 specification of the Refraction model, with both Live refit and Published values",
  "His later Bitcoin Percentile Model chart, in his article of 3 December 2026, uses a different anchor and decay, and he has not published their coefficients.",
  "On his table of 2 December 2026 its lines sat about 8-12% below the app's published Refraction lines, while the percentile reading of the price was similar, so the lines here will not match his current chart.",
];
const RF_SPEC_HELP = "Which version, Refraction: Live refit and Published both follow Plan C's 2026-11-24 specification of the model.";
test("v0.6.1: the 2026-11-24 specification label is shown in Refraction (Live and Published) and gone in the other three modes", async () => {
  // the explainer paragraph lives in the Refraction panel only, unchanged by the Values switch
  const panelRf = DASHBOARD_HTML.slice(DASHBOARD_HTML.indexOf('id="explainPanelRf"'), DASHBOARD_HTML.indexOf('id="explainPanelTr"'));
  for (const s of RF_SPEC_P) {
    assert.ok(panelRf.includes(s), "Refraction explainer lacks: " + s);
    assert.equal(DASHBOARD_HTML.replace(APP_JS, "").split(s).length, 2, "said once in the shell: " + s);
  }
  assert.ok(!/<p id="rfExplainSpec" data-pub/.test(DASHBOARD_HTML), "same wording for both values");
  for (const fitSource of ["live", "published"]) {
    const b = await boot({ model: "refraction", fitSource, prefs: { "bpl.prefs.v1": JSON.stringify({ explain: true }) } });
    const rfState = (what: string): void => {
      assert.equal(modeOf(b), "refraction", what);
      assert.equal(valuesOf(b), fitSource, what);
      assert.ok(b.el("bandModeNote").textContent.startsWith("Refraction · " + RF_SPEC + " · "), what + ": " + b.el("bandModeNote").textContent);
      assert.equal(shown(b, "explainPanelRf"), true, what + ": explainer");
      assert.ok(help(b, "valuesSwitch").includes(RF_SPEC_HELP), what + ": popover");
      assert.ok(help(b, "valuesSwitch").includes("its lines were about 8-12% lower than the app's published Refraction lines"), what);
    };
    if (!shown(b, "explainPanelRf")) { click(b, "explainToggle"); await b.flush(); }
    rfState(fitSource + " boot");
    for (const m of ["powerLaw", "trends", "ema10050"]) {
      click(b, "model_" + m); await b.flush();
      const what = fitSource + " -> " + m;
      assert.equal(modeOf(b), m, what);
      assert.ok(!b.el("bandModeNote").textContent.includes("2026-11-24"), what + ": " + b.el("bandModeNote").textContent);
      assert.equal(shown(b, "explainPanelRf"), false, what + ": explainer");
      assert.ok(!help(b, "valuesSwitch").includes("Which version, Refraction"), what + ": popover");
      assert.ok(!help(b, "valuesSwitch").includes("8-12%"), what + ": popover");
      click(b, "model_refraction"); await b.flush();
      rfState(what + " -> refraction");
    }
  }
});
