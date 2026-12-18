#!/usr/bin/env python3
# REFERENCE IMPLEMENTATION (not used at runtime).
#
# The Python implementation the TypeScript engine in src/ema10050.ts is validated
# against (v0.6.0 "100/50" mode, after Plan C's "Bitcoin 100/50 Model" of 2026-12-18; an
# independent re-implementation). It reproduces all 25 numbers he published that day on
# Coin Metrics PriceUSD daily closes. src/fixtures/ema10050Golden.ts holds what it produces
# on the app's bundled fixture (scripts/gen_ema10050_golden_ts.py). Standard library only;
# the app itself has no Python runtime dependency and this directory is not in the image.
"""Reference implementation of Plan C's "Bitcoin 100/50 Model" (100-week EMA and the
"50% below" line); the specification is in the README's "100/50" section.  Standard library only.

Usage:
    python3 reference.py data/cm_daily.csv                 # print every published number
    python3 reference.py data/cm_daily.csv --json out.json # also write a golden file
    python3 reference.py data/cm_daily.csv --asof 2026-12-17

Specification:
  * Input: one USD close per UTC calendar day (Coin Metrics PriceUSD), no gaps.
  * Weekly close = the close of each Sunday (weeks run Monday..Sunday, as on TradingView).
  * Weekly EMA over ALL available Sunday closes:  alpha = 2/(100+1);
        W[0] = first Sunday close;  W[k] = alpha*C_sun[k] + (1-alpha)*W[k-1].
  * Daily ("live") EMA for every day d:  E[d] = alpha*close[d] + (1-alpha)*W[last Sunday strictly before d].
        On a Sunday this equals W of that Sunday.  (TradingView's value for the still-open weekly bar.)
  * Blue line = 0.5 * E[d].   Deviation dev[d] = close[d]/E[d] - 1.
  * Statistics sample: daily closes from SAMPLE_START (2013-12-01) to the as-of date, inclusive.
  * Cycle windows (rows of the table) are fixed two-calendar-year bear windows; counts are the number
    of daily closes with dev < -X (strict) inside the window (current window truncated at as-of).
"""
import csv, json, sys, datetime as dt

ALPHA = 2.0 / (100 + 1)
WEEK_END_WEEKDAY = 6            # Python: Monday=0 ... Sunday=6
SAMPLE_START = dt.date(2013, 12, 1)
THRESHOLDS = (0.20, 0.30, 0.40, 0.50)
CYCLES = [  # label, window start, window end (inclusive)
    ("Jan 2015", dt.date(2014, 1, 1), dt.date(2015, 12, 31)),
    ("Dec 2018", dt.date(2018, 1, 1), dt.date(2019, 12, 31)),
    ("Nov 2022", dt.date(2022, 1, 1), dt.date(2023, 12, 31)),
    ("Dec 2026", dt.date(2026, 1, 1), dt.date(2027, 12, 31)),
]

def load(path):
    rows = []
    with open(path) as f:
        for r in csv.DictReader(f):
            rows.append((dt.date.fromisoformat(r["date"]), float(r["close"])))
    rows.sort()
    for (a, _), (b, _) in zip(rows, rows[1:]):
        if (b - a).days != 1:
            raise ValueError(f"gap or duplicate between {a} and {b}")
    return rows

def compute(rows):
    """Return list of dicts: date, close, ema (live daily), weekly_ema (last completed Sunday W, or None)."""
    out = []
    w_prev = None          # W of the last Sunday strictly before the current day
    for d, c in rows:
        if w_prev is None:
            ema = c if d.weekday() == WEEK_END_WEEKDAY else None   # nothing defined before first Sunday
        else:
            ema = ALPHA * c + (1 - ALPHA) * w_prev
        if d.weekday() == WEEK_END_WEEKDAY:
            w_prev = c if w_prev is None else ema                   # Sunday: live value becomes final W
        out.append({"date": d, "close": c, "ema": ema})
    return out

def stats(series, asof):
    s = [x for x in series if x["ema"] is not None and x["date"] <= asof]
    dev = {x["date"]: x["close"] / x["ema"] - 1 for x in s}
    today = s[-1]
    samp = [x for x in s if x["date"] >= SAMPLE_START]
    devs = [dev[x["date"]] for x in samp]
    n = len(devs)
    above = sum(v > 0 for v in devs)
    t = dev[today["date"]]
    further = sum(v < t for v in devs)
    half = [x["date"].isoformat() for x in samp if dev[x["date"]] < -0.5]
    cycles = []
    for label, a, b in CYCLES:
        w = [(x["date"], dev[x["date"]]) for x in s if a <= x["date"] <= min(b, asof)]
        if not w:
            continue
        dmin, vmin = min(w, key=lambda p: p[1])
        cycles.append({"cycle_low": label, "window": [a.isoformat(), min(b, asof).isoformat()],
                       "deepest_pct": round(vmin * 100, 4), "deepest_date": dmin.isoformat(),
                       "days_below": {f"{int(th*100)}%": sum(v < -th for _, v in w) for th in THRESHOLDS}})
    return {
        "asof": today["date"].isoformat(), "close": today["close"], "ema100w": today["ema"],
        "half_line": today["ema"] / 2, "deviation_pct": t * 100,
        "sample": [SAMPLE_START.isoformat(), today["date"].isoformat()], "sample_days": n,
        "pct_above": above / n * 100, "pct_below": (n - above) / n * 100,
        "closes_below_half_line": half, "closes_further_below_than_asof": further,
        "further_pct_of_days": further / n * 100, "cycles": cycles,
    }

def main():
    args = sys.argv[1:]
    if not args:
        sys.exit(__doc__)
    path = args[0]
    asof = dt.date.fromisoformat(args[args.index("--asof") + 1]) if "--asof" in args else None
    rows = load(path)
    series = compute(rows)
    asof = asof or rows[-1][0]
    st = stats(series, asof)
    print(f"As of {st['asof']}: close ${st['close']:,.0f}  100-week EMA ${st['ema100w']:,.0f}  "
          f"50% below ${st['half_line']:,.0f}  vs EMA {st['deviation_pct']:.1f}%")
    print(f"Sample {st['sample'][0]}..{st['sample'][1]} ({st['sample_days']} daily closes): "
          f"above EMA {st['pct_above']:.1f}%  below {st['pct_below']:.1f}%")
    print(f"Closes below the 50% line: {st['closes_below_half_line']}")
    print(f"Closes further below the EMA than as-of: {st['closes_further_below_than_asof']} "
          f"({st['further_pct_of_days']:.1f}% of days)")
    print(f"{'Cycle low':10s} {'deepest':>9s} {'date':>11s}   >20%  >30%  >40%  >50%")
    for c in st["cycles"]:
        db = c["days_below"]
        print(f"{c['cycle_low']:10s} {c['deepest_pct']:8.1f}% {c['deepest_date']:>11s}  "
              f"{db['20%']:5d} {db['30%']:5d} {db['40%']:5d} {db['50%']:5d}")
    if "--json" in args:
        out = args[args.index("--json") + 1]
        golden = {"spec": {"alpha": ALPHA, "week_end": "Sunday (UTC daily close)", "daily_mapping": "live",
                           "sample_start": SAMPLE_START.isoformat(),
                           "cycles": [[l, a.isoformat(), b.isoformat()] for l, a, b in CYCLES],
                           "source_csv": path},
                  "stats": st,
                  "series": [[x["date"].isoformat(), x["close"], x["ema"]] for x in series
                             if x["ema"] is not None and x["date"] <= asof]}
        with open(out, "w") as f:
            json.dump(golden, f, separators=(",", ":"))
        print(f"wrote {out} ({len(golden['series'])} daily rows)")

if __name__ == "__main__":
    main()
