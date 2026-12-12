import { test } from "node:test";
import assert from "node:assert/strict";
import { buildActualValueSeries, buildAdjustedValueSeries, buildReturnSeries, buildPerformanceComparison, findDataGaps, paddedReturnDomain, seriesGradientOffset } from "../lib/portfolio-chart";
import type { PerformanceRow } from "../lib/sheets";

test("cash-flow-adjusted value uses signed deposits and ends at the actual account value", () => {
  // Mirrors the real account shape: $50, a $25 addition, then another $25
  // addition. NAV/unit correction rows must not influence this calculation.
  const performance: PerformanceRow[] = [
    { date: "2026-07-01", portfolioValue: 50, spyPrice: 746, unitsOutstanding: null, navPerUnit: null },
    { date: "2026-07-02", portfolioValue: 49.72, spyPrice: 744, unitsOutstanding: null, navPerUnit: null },
    { date: "2026-07-06", portfolioValue: 74.69, spyPrice: 749, unitsOutstanding: null, navPerUnit: null },
    { date: "2026-07-12", portfolioValue: 75.91, spyPrice: 755, unitsOutstanding: 75, navPerUnit: 1.0121 },
    { date: "2026-07-13", portfolioValue: 100.48, spyPrice: 750, unitsOutstanding: 75, navPerUnit: 1.3397 },
    { date: "2026-07-13", portfolioValue: 100.39, spyPrice: 749, unitsOutstanding: 99.7011, navPerUnit: 1.0069 },
  ];

  const series = buildAdjustedValueSeries(performance, [
    { date: "2026-07-06", amount: 25 },
    { date: "2026-07-13", amount: 25 },
  ]);
  const values = series.map((point) => Number(point.Value.toFixed(2)));

  assert.equal(values.at(-1), 100.39);
  assert.ok(Math.max(...values) - Math.min(...values) < 2, `unexpected cash-flow spike: ${values.join(", ")}`);
  assert.ok(!values.some((value) => value > 120));
});

test("SPY comparison uses signed cash flows, not unstable NAV corrections", () => {
  const performance: PerformanceRow[] = [
    { date: "2026-07-10", portfolioValue: 50, spyPrice: 500, unitsOutstanding: null, navPerUnit: null },
    { date: "2026-07-11", portfolioValue: 50.5, spyPrice: 505, unitsOutstanding: 50, navPerUnit: 2.5 },
    { date: "2026-07-12", portfolioValue: 100, spyPrice: 510, unitsOutstanding: 100, navPerUnit: 0.5 },
  ];

  const comparison = buildPerformanceComparison(performance, [{ date: "2026-07-12", amount: 50 }]);

  assert.equal(comparison.length, 3);
  assert.equal(comparison[0].Portfolio, 0);
  // $50 of the $100 close was a contribution. The remaining $50 was a small
  // loss from the prior $50.50 close, which offsets the first day's gain.
  assert.equal(Number(comparison.at(-1)?.Portfolio.toFixed(4)), 0);
  assert.equal(Number(comparison.at(-1)?.["S&P 500"].toFixed(4)), 2);
});

test("a genuine large market move is retained when no signed cash flow exists", () => {
  const performance: PerformanceRow[] = [
    { date: "2026-07-10", portfolioValue: 100, spyPrice: 500, unitsOutstanding: null, navPerUnit: null },
    { date: "2026-07-11", portfolioValue: 125, spyPrice: 505, unitsOutstanding: null, navPerUnit: null },
  ];
  const comparison = buildPerformanceComparison(performance);

  assert.equal(comparison.at(-1)?.Portfolio, 25);
});

test("performance snapshots are calculated chronologically and duplicate dates use the final correction", () => {
  const performance: PerformanceRow[] = [
    { date: "2026-07-12", portfolioValue: 120, spyPrice: 510, unitsOutstanding: null, navPerUnit: null },
    { date: "2026-07-10", portfolioValue: 100, spyPrice: 500, unitsOutstanding: null, navPerUnit: null },
    { date: "2026-07-11", portfolioValue: 110, spyPrice: 505, unitsOutstanding: null, navPerUnit: null },
    { date: "2026-07-12", portfolioValue: 121, spyPrice: 510, unitsOutstanding: null, navPerUnit: null },
  ];
  const comparison = buildPerformanceComparison(performance);

  assert.deepEqual(comparison.map((point) => point.date), ["2026-07-10", "2026-07-11", "2026-07-12"]);
  assert.equal(Number(comparison.at(-1)?.Portfolio.toFixed(2)), 21);
});

test("paddedReturnDomain keeps small return differences visually proportional", () => {
  assert.deepEqual(paddedReturnDomain([0, 1.167, 0.1125]), [-5, 5]);
});

test("paddedReturnDomain expands for larger return ranges while keeping zero visible", () => {
  const domain = paddedReturnDomain([-8, 18]);

  assert.equal(domain[0], -12.68);
  assert.equal(domain[1], 22.68);
});

// ─── Dollar axis must never invent a balance ────────────────────────────────

test("actual value series reports the recorded balance, never a rebased one", () => {
  // 12 Jun the account held $100. A $100 deposit lands on 24 Jul, taking it to
  // $200. The rebasing path restates the opening balance as $200 — "as if
  // today's capital had always been here" — which is a legitimate *return*
  // view but a false *balance* history. The dollar axis must show the record.
  const performance = [
    { date: "2026-06-12", portfolioValue: 100, spyPrice: null },
    { date: "2026-07-24", portfolioValue: 200, spyPrice: null },
  ];
  const flows = [{ date: "2026-07-24", amount: 100 }];

  assert.deepEqual(buildActualValueSeries(performance), [
    { date: "2026-06-12", Value: 100 },
    { date: "2026-07-24", Value: 200 },
  ]);

  const rebased = buildAdjustedValueSeries(performance, flows);
  assert.equal(rebased[0].Value, 200, "rebasing inflates the opening balance by the deposit");
  assert.equal(buildActualValueSeries(performance)[0].Value, 100);
});

test("without a recorded cash flow the two series agree", () => {
  // Worth pinning: the distortion comes from rebasing a *recorded* flow, not
  // from a missing one. With no flows the rebased curve is the balance curve.
  const performance = [
    { date: "2026-06-12", portfolioValue: 100, spyPrice: null },
    { date: "2026-07-24", portfolioValue: 200, spyPrice: null },
  ];
  assert.deepEqual(buildAdjustedValueSeries(performance, []), buildActualValueSeries(performance));
});

test("actual value series drops non-positive and undated snapshots", () => {
  const series = buildActualValueSeries([
    { date: "2026-06-12", portfolioValue: 0, spyPrice: null },
    { date: "2026-06-13", portfolioValue: null, spyPrice: null },
    { date: "2026-06-14", portfolioValue: 100, spyPrice: null },
  ]);
  assert.deepEqual(series, [{ date: "2026-06-14", Value: 100 }]);
});

test("actual value series uses the final correction for a duplicated date", () => {
  const series = buildActualValueSeries([
    { date: "2026-06-12", portfolioValue: 90, spyPrice: null },
    { date: "2026-06-12", portfolioValue: 100, spyPrice: null },
  ]);
  assert.deepEqual(series, [{ date: "2026-06-12", Value: 100 }]);
});

// ─── Benchmark continuity ───────────────────────────────────────────────────

test("SPY comparison carries the last known close forward across gaps", () => {
  const comparison = buildPerformanceComparison(
    [
      { date: "2026-06-12", portfolioValue: 100, spyPrice: 500 },
      { date: "2026-06-13", portfolioValue: 110, spyPrice: null },
      { date: "2026-06-14", portfolioValue: 120, spyPrice: 550 },
    ],
    [],
  );

  // Every portfolio point is kept, not just the two with an SPY close.
  assert.equal(comparison.length, 3);
  assert.deepEqual(comparison.map((p) => p.date), ["2026-06-12", "2026-06-13", "2026-06-14"]);
  // The gap day holds the previous close, so the benchmark is flat, not absent.
  assert.equal(comparison[1]["S&P 500"], 0);
  assert.ok(Math.abs(comparison[2]["S&P 500"] - 10) < 1e-9);
  assert.ok(Math.abs(comparison[2].Portfolio - 20) < 1e-9);
  assert.ok(Math.abs(comparison[2].spread - 10) < 1e-9);
});

test("SPY comparison still returns nothing when no close is ever recorded", () => {
  const comparison = buildPerformanceComparison(
    [
      { date: "2026-06-12", portfolioValue: 100, spyPrice: null },
      { date: "2026-06-13", portfolioValue: 110, spyPrice: null },
    ],
    [],
  );
  assert.deepEqual(comparison, []);
});

// ─── Return series: deposits must not read as performance ───────────────────

test("return series shows no step when the account is funded", () => {
  // Funded $50 -> $75 -> $100 with no market movement at all. A balance chart
  // shows two large steps; performance is flat, which is the truth.
  const performance = [
    { date: "2026-06-01", portfolioValue: 50, spyPrice: null },
    { date: "2026-06-02", portfolioValue: 75, spyPrice: null },
    { date: "2026-06-03", portfolioValue: 100, spyPrice: null },
  ];
  const flows = [
    { date: "2026-06-02", amount: 25 },
    { date: "2026-06-03", amount: 25 },
  ];

  const series = buildReturnSeries(performance, flows);
  assert.deepEqual(series.map((p) => p.date), ["2026-06-01", "2026-06-02", "2026-06-03"]);
  for (const point of series) {
    assert.ok(Math.abs(point.Portfolio) < 1e-9, `${point.date} should be flat, got ${point.Portfolio}`);
  }
});

test("return series still reports genuine market movement", () => {
  // $50 funded to $75, then the market takes it to $90: +20% on the interval.
  const series = buildReturnSeries(
    [
      { date: "2026-06-01", portfolioValue: 50, spyPrice: null },
      { date: "2026-06-02", portfolioValue: 75, spyPrice: null },
      { date: "2026-06-03", portfolioValue: 90, spyPrice: null },
    ],
    [{ date: "2026-06-02", amount: 25 }],
  );
  assert.ok(Math.abs(series[1].Portfolio) < 1e-9);
  assert.ok(Math.abs(series[2].Portfolio - 20) < 1e-9);
});

test("return series starts at zero and needs no SPY history", () => {
  const series = buildReturnSeries(
    [
      { date: "2026-06-01", portfolioValue: 100, spyPrice: null },
      { date: "2026-06-02", portfolioValue: 110, spyPrice: null },
    ],
    [],
  );
  assert.equal(series[0].Portfolio, 0);
  assert.ok(Math.abs(series[1].Portfolio - 10) < 1e-9);
});

// ─── Cash flows must be matched to their interval, not an exact row date ────

test("a deposit dated between snapshots is still removed from performance", () => {
  // $50 funded to $75 by a deposit on the 2nd, but the sheet has no row that
  // day — a weekend or any gap. Exact-date matching missed it and compounded
  // the deposit as a 50% market gain.
  const series = buildReturnSeries(
    [
      { date: "2026-06-01", portfolioValue: 50, spyPrice: null },
      { date: "2026-06-03", portfolioValue: 75, spyPrice: null },
    ],
    [{ date: "2026-06-02", amount: 25 }],
  );
  assert.ok(
    Math.abs(series[1].Portfolio) < 1e-9,
    `funding must not read as return, got ${series[1].Portfolio}%`,
  );
});

test("multiple flows inside one interval are netted", () => {
  const series = buildReturnSeries(
    [
      { date: "2026-06-01", portfolioValue: 50, spyPrice: null },
      { date: "2026-06-05", portfolioValue: 100, spyPrice: null },
    ],
    [
      { date: "2026-06-02", amount: 30 },
      { date: "2026-06-04", amount: -5 },
      { date: "2026-06-03", amount: 25 },
    ],
  );
  assert.ok(Math.abs(series[1].Portfolio) < 1e-9);
});

test("flows before the first snapshot belong to the opening balance", () => {
  // The opening contribution is what created the first balance; subtracting it
  // again would invent a loss.
  const series = buildReturnSeries(
    [
      { date: "2026-06-10", portfolioValue: 100, spyPrice: null },
      { date: "2026-06-11", portfolioValue: 110, spyPrice: null },
    ],
    [{ date: "2026-06-01", amount: 100 }],
  );
  assert.equal(series[0].Portfolio, 0);
  assert.ok(Math.abs(series[1].Portfolio - 10) < 1e-9);
});

test("normalized series rebases to today's balance without a funding step", () => {
  // $50 funded to $100 with a 10% market gain after. Every point is expressed
  // in today's capital, so the curve moves only with the market.
  const series = buildAdjustedValueSeries(
    [
      { date: "2026-06-01", portfolioValue: 50, spyPrice: null },
      { date: "2026-06-02", portfolioValue: 100, spyPrice: null },
      { date: "2026-06-03", portfolioValue: 110, spyPrice: null },
    ],
    [{ date: "2026-06-02", amount: 50 }],
  );
  assert.equal(series.at(-1)?.Value, 110, "ends at the real balance");
  // No step across the funding date: both early points sit at the same level.
  assert.ok(Math.abs(series[0].Value - series[1].Value) < 1e-9);
  assert.ok(Math.abs(series[0].Value - 100) < 1e-9);
});

// ── NAV-per-unit return path ───────────────────────────────────────────────
//
// Once unit accounting exists the investor ledger stops being a record of
// incremental cash: switching it on re-registers the whole account at a rebased
// NAV, so its entries on that date include capital already in the account.
// Differencing them against balances is what made a $50 seed plus a $25 deposit
// read as a +50% gain. These pin the reconciliation that replaced it.

/** The shape of the live sheet: seed, an unledgered deposit, then unit accounting. */
const REBASED_LEDGER_HISTORY = [
  { date: "2026-06-29", portfolioValue: 50, spyPrice: null, unitsOutstanding: null, navPerUnit: null },
  { date: "2026-07-03", portfolioValue: 49.72, spyPrice: null, unitsOutstanding: null, navPerUnit: null },
  // $25 lands here, but the ledger stamps it on the following day.
  { date: "2026-07-06", portfolioValue: 74.77, spyPrice: null, unitsOutstanding: null, navPerUnit: null },
  { date: "2026-07-07", portfolioValue: 74.88, spyPrice: null, unitsOutstanding: 75, navPerUnit: 0.9984 },
  { date: "2026-07-12", portfolioValue: 75.91, spyPrice: null, unitsOutstanding: 75, navPerUnit: 1.0121 },
  // A second deposit: units rise, NAV does not move with the balance.
  { date: "2026-07-13", portfolioValue: 100.37, spyPrice: null, unitsOutstanding: 99.7011, navPerUnit: 1.0067 },
  { date: "2026-07-24", portfolioValue: 100.6, spyPrice: null, unitsOutstanding: 99.7011, navPerUnit: 1.0091 },
];

// $75 registered at the anchor — $50 of which was already in the account.
const REBASED_LEDGER_FLOWS = [
  { date: "2026-07-07", amount: 25 },
  { date: "2026-07-07", amount: 25 },
  { date: "2026-07-07", amount: 25 },
  { date: "2026-07-13", amount: 25 },
];

test("a deposit the ledger mis-dates is never compounded as return", () => {
  const series = buildReturnSeries(REBASED_LEDGER_HISTORY, REBASED_LEDGER_FLOWS);
  // The account doubled on deposits alone; real market movement is under 1%.
  assert.ok(
    Math.abs(series.at(-1)!.Portfolio) < 2,
    `funding must not read as return, got ${series.at(-1)!.Portfolio}%`,
  );
  // And no single step may swallow a deposit either.
  for (let i = 1; i < series.length; i += 1) {
    const step = series[i].Portfolio - series[i - 1].Portfolio;
    assert.ok(Math.abs(step) < 2, `step at ${series[i].date} was ${step}%`);
  }
});

test("normalized series stays at today's capital across both deposits", () => {
  const series = buildAdjustedValueSeries(REBASED_LEDGER_HISTORY, REBASED_LEDGER_FLOWS);
  assert.equal(series.at(-1)?.Value, 100.6, "ends on the real balance");
  // Every point sits at today's level: no $66 start, no step at either deposit.
  for (const point of series) {
    assert.ok(
      Math.abs(point.Value - 100.6) < 2,
      `${point.date} drifted to $${point.Value.toFixed(2)}`,
    );
  }
});

test("NAV drives the return once unit accounting exists, ignoring ledger dates", () => {
  // After the anchor the ledger is not consulted at all, so mis-dating the
  // second deposit — or dropping it from the ledger outright — cannot move the
  // reported return. Only NAV can.
  const baseline = buildReturnSeries(REBASED_LEDGER_HISTORY, REBASED_LEDGER_FLOWS);
  const misdated = buildReturnSeries(
    REBASED_LEDGER_HISTORY,
    REBASED_LEDGER_FLOWS.map((flow) =>
      flow.date === "2026-07-13" ? { ...flow, date: "2026-07-22" } : flow,
    ),
  );
  const missing = buildReturnSeries(
    REBASED_LEDGER_HISTORY,
    REBASED_LEDGER_FLOWS.filter((flow) => flow.date !== "2026-07-13"),
  );
  const signature = (series: typeof baseline) => series.map((p) => p.Portfolio.toFixed(6));
  assert.deepEqual(signature(misdated), signature(baseline));
  assert.deepEqual(signature(missing), signature(baseline));
});

test("unreconcilable pre-unit history is dropped rather than drawn wrong", () => {
  // $500 registered at the anchor against a $50 opening balance, so $450 entered
  // before units existed — but it arrived in two moves and no single step comes
  // close to $450. Rather than pin it to the wrong interval and invent a return,
  // the curve must start at the anchor.
  const series = buildReturnSeries(
    [
      { date: "2026-06-29", portfolioValue: 50, spyPrice: null, unitsOutstanding: null, navPerUnit: null },
      { date: "2026-07-03", portfolioValue: 300, spyPrice: null, unitsOutstanding: null, navPerUnit: null },
      { date: "2026-07-07", portfolioValue: 500, spyPrice: null, unitsOutstanding: 500, navPerUnit: 1 },
      { date: "2026-07-08", portfolioValue: 505, spyPrice: null, unitsOutstanding: 500, navPerUnit: 1.01 },
    ],
    [{ date: "2026-07-07", amount: 500 }],
  );
  assert.equal(series[0].date, "2026-07-07", "starts at the anchor");
  assert.ok(Math.abs(series.at(-1)!.Portfolio - 1) < 1e-6, "reports the real 1% NAV gain");
});

test("a history with no unit accounting still uses the signed cash-flow path", () => {
  // Unchanged behaviour for agent sheets that never adopted units.
  const series = buildReturnSeries(
    [
      { date: "2026-06-01", portfolioValue: 50, spyPrice: null },
      { date: "2026-06-02", portfolioValue: 100, spyPrice: null },
      { date: "2026-06-03", portfolioValue: 110, spyPrice: null },
    ],
    [{ date: "2026-06-02", amount: 50 }],
  );
  assert.equal(series[0].Portfolio, 0);
  assert.ok(Math.abs(series[1].Portfolio) < 1e-9, "funding is not a gain");
  assert.ok(Math.abs(series[2].Portfolio - 10) < 1e-9, "the 10% move survives");
});

test("a stretch with no records is reported as a gap, and weekends and holidays are not", () => {
  const dates = [
    "2026-08-10", "2026-08-11", "2026-08-12", "2026-08-13", // Aug 13 is the last record before the gap
    "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04",
    "2026-09-08", // a long weekend: 4 days, not a gap
    "2026-09-22",
    "2026-10-27", // 35 days after the last record
    "2026-10-28",
  ];
  const gaps = findDataGaps(dates.map((date) => ({ date })));
  assert.deepEqual(gaps.map((g) => [g.from, g.to, g.days, g.label]), [
    ["2026-08-13", "2026-09-01", 19, "Aug 14 – Aug 31"],
    ["2026-09-08", "2026-09-22", 14, "Sep 9 – Sep 21"],
    ["2026-09-22", "2026-10-27", 35, "Sep 23 – Oct 26"],
  ]);
  // The exact boundary: records 6 days apart (5 days with none) are not a gap; 7 apart (6 with none) are.
  assert.deepEqual(findDataGaps([{ date: "2026-08-10" }, { date: "2026-08-16" }]), []);
  assert.deepEqual(findDataGaps([{ date: "2026-08-10" }, { date: "2026-08-17" }]).map((g) => [g.days, g.label]), [[7, "Aug 11 – Aug 16"]]);
  assert.deepEqual(findDataGaps([]), []);
  assert.deepEqual(findDataGaps([{ date: "2026-08-10" }]), []);
  assert.deepEqual(findDataGaps([{ date: "2026-08-07" }, { date: "2026-08-10" }]), [], "a plain weekend is not a gap");
  assert.deepEqual(findDataGaps([{ date: "bad" }, { date: "2026-08-10" }]), [], "an unreadable date is skipped, not guessed");
});

test("the live comparison for the Aug 13 to Sep 1 gap is not smoothed into extra points", () => {
  // The chart only plots recorded dates. A gap must stay a gap in the data, so the
  // comparison never invents a point inside it.
  const performance: PerformanceRow[] = [
    { date: "2026-08-12", portfolioValue: 99.7, spyPrice: 770, unitsOutstanding: 99.7011, navPerUnit: 1.0 },
    { date: "2026-08-13", portfolioValue: 99.7, spyPrice: 777, unitsOutstanding: 99.7011, navPerUnit: 1.0 },
    { date: "2026-09-01", portfolioValue: 99.45, spyPrice: 763, unitsOutstanding: 99.7011, navPerUnit: 0.9975 },
  ];
  const points = buildPerformanceComparison(performance, []);
  assert.deepEqual(points.map((p) => p.date), ["2026-08-12", "2026-08-13", "2026-09-01"]);
  assert.equal(findDataGaps(points).length, 1);
});

test("gradient break is measured against the series, not a padded axis domain", () => {
  // The break must sit where the series crosses the threshold, as a fraction of
  // the drawn path's own bounding box. 90 is the midpoint of 80..100, so a
  // threshold of 90 splits the box exactly in half.
  assert.equal(seriesGradientOffset([80, 90, 100], 90), 0.5);
  assert.equal(seriesGradientOffset([100, 80], 95), 0.25);
});

test("a series entirely on one side of the threshold renders one colour", () => {
  // This is the case that broke: the growth chart's threshold is the window's
  // opening value, so on a monotonic window it equals the series min or max. An
  // offset measured against the padded domain landed outside 0-1 here and
  // flipped the whole chart to the wrong colour.
  assert.equal(seriesGradientOffset([100, 110, 120], 100), 1, "rising off the open is all green");
  assert.equal(seriesGradientOffset([100, 90, 80], 100), 0, "falling off the open is all red");
  assert.equal(seriesGradientOffset([120, 130], 100), 1, "threshold below the series is all green");
  assert.equal(seriesGradientOffset([80, 90], 100), 0, "threshold above the series is all red");
});

test("gradient break survives flat and empty series", () => {
  assert.equal(seriesGradientOffset([50, 50, 50], 50), 1);
  assert.equal(seriesGradientOffset([50, 50], 60), 0);
  assert.equal(seriesGradientOffset([], 0), 1);
  assert.equal(seriesGradientOffset([NaN, Infinity], 0), 1);
});
