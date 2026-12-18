"""Generate src/fixtures/ema10050Golden.ts from the 100/50 reference on the bundled fixture.

Usage (from the repository root):
  python3 -I scripts/gen_ema10050_golden_ts.py src/fixtures/history.ts src/fixtures/ema10050Golden.ts

INPUT: the app's own bundled price fixture (src/fixtures/history.ts: the blockchain.info
snapshot, y > 0 rows, unix seconds mapped to UTC dates - exactly what HISTORY_FIXTURE is).
The Coin Metrics series Plan C uses is NOT bundled (licence), so the golden checks the
engine against the reference on the app's data; the Coin Metrics comparison is a separate,
uncommitted check (see README).

The reference (scripts/reference/ema10050_reference.py, standard library only) computes the
daily series and the statistics. Only EXPECTED values are written: the statistics, the cycle
table, a checksum of the whole daily series and every 50th day (plus the first weekly close
and the last day). The test rebuilds the input from HISTORY_FIXTURE and checks `input` first.

Floats are emitted with Python repr (shortest round-trip), so every number in the TS file
parses to the identical IEEE double the reference produced.
"""
import datetime as dt
import hashlib
import importlib.util
import json
import math
import os
import re
import sys

sys.dont_write_bytecode = True


def js(v):
    return json.dumps(v, allow_nan=False)


def load_reference():
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "reference", "ema10050_reference.py")
    spec = importlib.util.spec_from_file_location("ema10050_reference", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod, path


def fixture_rows(path):
    src = open(path, encoding="utf8").read()
    body = src.split("MARKET_PRICE_VALUES")[1].split("];")[0]
    rows = []
    for a, b in re.findall(r"\[(\d+),\s*([0-9.eE+-]+)\]", body):
        t, y = int(a), float(b)
        if y > 0:
            rows.append((dt.datetime.fromtimestamp(t, dt.timezone.utc).date(), y))
    rows.sort()
    for (a, _), (b, _) in zip(rows, rows[1:]):
        if (b - a).days != 1:
            raise SystemExit("fixture has a gap or duplicate between %s and %s" % (a, b))
    return rows


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    ref, ref_path = load_reference()
    rows = fixture_rows(sys.argv[1])
    series = ref.compute(rows)
    st = ref.stats(series, rows[-1][0])
    valued = [x for x in series if x["ema"] is not None]
    first_ema = valued[0]
    pick = [x for i, x in enumerate(series) if x["ema"] is not None and (i % 50 == 0)]
    for extra in (first_ema, series[-1]):
        if extra not in pick:
            pick.append(extra)
    pick.sort(key=lambda x: x["date"])
    ref_sha = hashlib.sha256(open(ref_path, "rb").read()).hexdigest()
    out = []
    w = out.append
    w("/**")
    w(" * Golden expected values for the 100/50 engine tests (src/ema10050.test.ts).")
    w(" *")
    w(" * SOURCE   : scripts/reference/ema10050_reference.py (sha256 %s)" % ref_sha)
    w(" *            run on the app's bundled fixture (src/fixtures/history.ts, HISTORY_FIXTURE).")
    w(" * GENERATED: by scripts/gen_ema10050_golden_ts.py. Do not edit by hand.")
    w(" *")
    w(" * TEST DATA ONLY: blockchain.info daily averages, not Plan C's Coin Metrics closes, so these")
    w(" * are NOT his published numbers. Floats are Python repr: each literal is the reference's double.")
    w(" */")
    w("")
    w("export const EMA10050_GOLDEN = {")
    w("  input: { count: %s, firstDate: %s, lastDate: %s, sumUsd: %s }," % (
        js(len(rows)), js(rows[0][0].isoformat()), js(rows[-1][0].isoformat()), js(math.fsum(r[1] for r in rows))))
    w("  series: { valued: %s, firstEmaDate: %s, sumEma: %s }," % (
        js(len(valued)), js(first_ema["date"].isoformat()), js(math.fsum(x["ema"] for x in valued))))
    w("  /** [date, close, ema] on every 50th day, the first weekly close and the last day. */")
    w("  points: [")
    for x in pick:
        w("    [%s, %s, %s]," % (js(x["date"].isoformat()), js(x["close"]), js(x["ema"])))
    w("  ] as Array<[string, number, number]>,")
    w("  stats: {")
    for k in ("asof", "close", "ema100w", "half_line", "deviation_pct", "sample_days", "pct_above", "pct_below",
              "closes_further_below_than_asof", "further_pct_of_days"):
        w("    %s: %s," % (k, js(st[k])))
    w("    sample: %s," % js(st["sample"]))
    w("    closes_below_half_line: %s," % js(st["closes_below_half_line"]))
    w("  },")
    # The reference labels its rows with Plan C's own row names (fixed strings); the app
    # labels a row with the month and year of its deepest close, so that is written here.
    w("  /** label = month and year of the deepest close (the reference's own labels are Plan C's fixed row names). */")
    w("  cycles: [")
    for c in st["cycles"]:
        c = dict(c, cycle_low=dt.date.fromisoformat(c["deepest_date"]).strftime("%b %Y"))
        db = c["days_below"]
        w("    { label: %s, window: %s, deepestPct: %s, deepestDate: %s, daysBelow: [%s, %s, %s, %s] }," % (
            js(c["cycle_low"]), js(c["window"]), js(c["deepest_pct"]), js(c["deepest_date"]),
            js(db["20%"]), js(db["30%"]), js(db["40%"]), js(db["50%"])))
    w("  ],")
    w("};")
    w("")
    open(sys.argv[2], "w", encoding="utf8").write("\n".join(out))
    print("wrote %s (%d points)" % (sys.argv[2], len(pick)))


if __name__ == "__main__":
    main()
