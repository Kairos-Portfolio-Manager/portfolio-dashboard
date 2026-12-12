import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  REVIEW_HISTORY_SCHEMA_VERSION, REVIEW_ID_RE, REVIEW_INDEX_KEY, REVIEW_KEY_PREFIX, SNAPSHOT_FIELDS, SNAPSHOT_KEY, SNAPSHOT_SCHEMA_VERSION,
  beatTiles, defaultHorizon, defaultLens, judgmentLenses, fmtET, fmtLongDate, performerCompanyNote, periodLabel, repeatedPerformerTickers, upcomingReviewAt, reviewIndexFrom, snapshotFromEnvelope, timeUntil,
  type JudgmentBlock, type JudgmentGroup, type LatestPitch, type MandateReview, type Performer, type PitchLabSnapshot, type RecentPitch, type ReviewIndexEntry, type ScoreMetric,
} from "../lib/pitch-lab";

const here = dirname(fileURLToPath(import.meta.url));
// PM_BACKEND_ROOT lets a worktree check the backend out somewhere other than the sibling folder.
const backendRoot = process.env.PM_BACKEND_ROOT ? resolve(process.env.PM_BACKEND_ROOT) : resolve(here, "../../portfolio-manager");

async function backendModule(relativePath: string) {
  const path = join(backendRoot, relativePath);
  assert.ok(existsSync(path), `Expected Portfolio Manager sibling module at ${path}`);
  return import(pathToFileURL(path).href);
}

const ranked = (percentile: number) => ({ status: "ranked", percentile, peerCount: 12 });

async function backendSnapshot(): Promise<PitchLabSnapshot> {
  const { buildPitchLabSnapshot } = await backendModule("lib/pitch-lab/dashboard-snapshot.js");
  const pitch = {
    id: "pitch_a", ticker: "NET", conviction: 8, convictionScale: 10, pitchedAt: "2026-11-02T22:44:00.000Z",
    rationale: { thesis: "Revenue growth is re-accelerating while the multiple sits below peers.", risks: ["Guidance could disappoint."] },
    peers: { ranks: { revGrowth: ranked(0.95), epsTrajectory: ranked(0.2) } },
  };
  const outcome = { pitchId: "pitch_a", horizonDays: 5, excessReturn: 0.03, grossReturn: 0.042, gradedAt: "2026-11-10T22:45:00.000Z", entryDate: "2026-11-03", exitDate: "2026-11-10" };
  return buildPitchLabSnapshot({ pitches: [pitch], outcomes: [outcome], now: new Date("2026-11-04T15:00:00Z") });
}

const keys = (value: object) => Object.keys(value).sort();

// ─── Cross-repo shape ────────────────────────────────────────────────────────

test("the backend snapshot has exactly the fields this site reads, at the version it expects", async () => {
  const snapshot = await backendSnapshot();
  const backend = await backendModule("lib/pitch-lab/dashboard-snapshot.js");
  const publisher = await backendModule("lib/pitch-lab-snapshot-publisher.js");
  assert.equal(backend.SNAPSHOT_SCHEMA_VERSION, SNAPSHOT_SCHEMA_VERSION);
  assert.equal(publisher.PITCH_LAB_SNAPSHOT_KEY, SNAPSHOT_KEY);
  assert.deepEqual(keys(snapshot), [...SNAPSHOT_FIELDS].sort());

  // Typed samples: TypeScript rejects a missing or extra field, the assertion ties the set to the backend.
  const latestSample: LatestPitch = { ticker: "", conviction: 0, convictionScale: 10, thesis: "", risk: "", mandateScore: snapshot.latest.pitches[0].mandateScore };
  assert.deepEqual(keys(snapshot.latest.pitches[0]), keys(latestSample));
  const metricSample: ScoreMetric = { id: "", label: "", category: "", status: "", percentile: null, peerCount: 0, band: null, points: null, maxPoints: 0 };
  assert.deepEqual(keys(snapshot.latest.pitches[0].mandateScore.metrics[0]), keys(metricSample));
  const recentSample: RecentPitch = { ticker: "", date: "", conviction: 0, convictionScale: 10, mandateScore: null, metricsScored: 0, metricsTotal: 9, categories: [], excessReturn: {} };
  assert.deepEqual(keys(snapshot.recent[0]), keys(recentSample));
  const performerSample: Performer = { ticker: "", pitchDate: "", entryDate: null, exitDate: null, horizonDays: 0, rawReturn: null, excessReturn: null };
  assert.deepEqual(keys(snapshot.performers!.best[0]), keys(performerSample));
});

test("the best/worst lists carry the raw return and the day we got in", async () => {
  const { performers } = await backendSnapshot();
  assert.ok(performers);
  assert.deepEqual(performers.best.map((r) => [r.ticker, r.rawReturn, r.entryDate, r.horizonDays]), [["NET", 0.042, "2026-11-03", 5]]);
  assert.deepEqual(performers.worst, [], "one pitch is never listed as both best and worst");
});

test("best/worst lists flag a company pitched more than once instead of presenting it as separate companies", () => {
  const row = (ticker: string, pitchDate: string): Performer => ({
    ticker, pitchDate, entryDate: pitchDate, exitDate: null, horizonDays: 20, rawReturn: 0.1, excessReturn: 0.08,
  });
  const repeated = [row("SLS", "2026-11-03"), row("ATEX", "2026-11-04"), row("ATEX", "2026-11-19"), row("SLS", "2026-10-19"), row("GKOS", "2026-10-27")];
  assert.deepEqual([...repeatedPerformerTickers(repeated)].sort(), ["ATEX", "SLS"]);
  assert.equal(performerCompanyNote(repeated), "5 pitches · 3 companies");

  const distinct = [row("A", "2026-11-03"), row("B", "2026-11-04")];
  assert.equal(repeatedPerformerTickers(distinct).size, 0);
  assert.equal(performerCompanyNote(distinct), null, "no note when every row is its own company");
  assert.equal(performerCompanyNote([]), null);
});

test("the parsed snapshot carries the score, the breakdown, and the next review time", async () => {
  const snapshot = snapshotFromEnvelope(JSON.stringify({ publishedAt: "2026-11-04T15:00:00Z", snapshot: await backendSnapshot() }));
  assert.ok(snapshot);
  const [pitch] = snapshot.latest.pitches;
  assert.equal(pitch.mandateScore.score, 4.5);
  assert.equal(pitch.mandateScore.metrics.find((m) => m.id === "revGrowth")?.band, "top 10%");
  assert.equal(snapshot.schedule.nextMandateReviewAt, "2026-11-07T00:40:00.000Z", "Friday 19:40 ET, the week's last trading day");
  assert.deepEqual(snapshot.recent[0].excessReturn, { 5: 0.03, 10: null, 20: null });
  assert.deepEqual(beatTiles(snapshot).map((t) => [t.horizonDays, t.beat, t.graded]), [[5, 1, 1], [10, 0, 0], [20, 0, 0]]);
  assert.equal(snapshotFromEnvelope({ snapshot: { ...snapshot, schemaVersion: "pitch-lab.snapshot.v1" } }), null, "an older snapshot is not misread");
  assert.equal(snapshotFromEnvelope(null), null);
});

test("review history: backend keys, ids and index rows match what the site reads", async () => {
  const publisher = await backendModule("lib/pitch-lab-review-publisher.js");
  assert.equal(publisher.PITCH_LAB_REVIEW_INDEX_KEY, REVIEW_INDEX_KEY);
  assert.equal(publisher.PITCH_LAB_REVIEW_KEY_PREFIX, REVIEW_KEY_PREFIX);
  assert.equal(publisher.REVIEW_HISTORY_SCHEMA_VERSION, REVIEW_HISTORY_SCHEMA_VERSION);

  const writes: [string, string][] = [];
  const redis = { set: async (key: string, value: string) => { writes.push([key, value]); return "OK"; } };
  const review = {
    id: "mr_0123456789abcdef0123", schemaVersion: "pitch-lab.mandate-review.v1", agentId: "agent-1", period: "2026-11",
    generatedAt: "2026-11-07T16:00:05.000Z", status: "insufficient_data", metrics: [],
    insufficientData: { gradedPitches: 14, independentWeeks: 3, moreNeeded: { pitches: 16, weeks: 5 } },
  };
  assert.match(review.id, REVIEW_ID_RE);
  await publisher.publishMandateReviewHistory([review], { redis });
  const index = reviewIndexFrom(writes.at(-1)?.[1]);
  assert.ok(index);
  const sample: ReviewIndexEntry = { id: "", period: "", generatedAt: "", status: "no_suggestions", gradedPitches: null, independentWeeks: null, recommended: 0, watch: 0, mandateScoreVerdict: null };
  assert.deepEqual(keys(index.reviews[0]), keys(sample));
  assert.equal(index.reviews[0].gradedPitches, 14);
  assert.equal(writes[0][0], `${REVIEW_KEY_PREFIX}${review.id}`);
  assert.equal(reviewIndexFrom(null), null, "no index yet → empty review page");
});

test("a generated review has the sections the review page renders", async () => {
  const { generateMandateReview, REQUIRED_REPORT_SCHEMA } = await backendModule("lib/pitch-lab/mandate-review.js");
  const { reviewScoring } = await backendModule("config/scoring/mandate-v2.js");
  const report = { schemaVersion: REQUIRED_REPORT_SCHEMA, options: { minSample: 30, minClusters: 8 }, periods: [{ id: "all", horizons: [{ horizonDays: 5, graded: 3, clusters: 1 }] }] };
  const review: MandateReview = generateMandateReview(report, reviewScoring("agent-1"), { now: new Date("2026-11-07T00:40:00Z") });
  assert.notEqual(review.status, "insufficient_data", "the review is no longer gated");
  assert.equal(review.sample?.stage, "early");
  assert.equal(review.period, "2026-11-06", "weekly reviews are named by the Friday they run");
  assert.ok(review.summary?.headline);
  assert.ok("mandateScore" in review && "conviction" in review && Array.isArray(review.caveats));
});

// ─── Formatting ──────────────────────────────────────────────────────────────

test("review times read in New York time with a plain countdown", () => {
  assert.equal(fmtET("2026-11-07T16:00:00.000Z"), "Sat, Nov 7 · 11:00 AM ET");
  assert.equal(timeUntil("2026-11-07T16:00:00.000Z", new Date("2026-11-04T15:00:00Z")), "in 3 days");
  assert.equal(timeUntil("2026-11-04T20:00:00.000Z", new Date("2026-11-04T15:00:00Z")), "in 5 hours");
  assert.equal(timeUntil("2026-11-04T15:20:00.000Z", new Date("2026-11-04T15:00:00Z")), "in 20 minutes");
  assert.equal(timeUntil("2026-11-04T14:00:00.000Z", new Date("2026-11-04T15:00:00Z")), "due now");
  assert.equal(periodLabel("2026-11"), "November 2026", "older monthly reviews keep their month");
  assert.equal(periodLabel("2026-11-14"), "Week of Nov 14, 2026");
  assert.equal(fmtLongDate("2026-11-14T16:00:00.000Z"), "Saturday, November 14, 2026");
  assert.equal(upcomingReviewAt("2026-11-14T16:00:00.000Z", new Date("2026-11-13T20:00:00Z")), "2026-11-14T16:00:00.000Z");
  assert.equal(upcomingReviewAt("2026-11-14T16:00:00.000Z", new Date("2026-11-14T17:00:00Z")), "2026-11-21T16:00:00.000Z", "a past review rolls to next Saturday");
  assert.equal(upcomingReviewAt(null), null);
  assert.equal(fmtET(null), "—");
});

// ─── Routes ──────────────────────────────────────────────────────────────────

test("Pitch Lab routes check permissions and only read pitchlab: keys", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  for (const path of ["app/api/pitch-lab/route.ts", "app/api/pitch-lab/reviews/[id]/route.ts"]) {
    const source = read(path);
    assert.match(source, /requireApiPermission/);
    assert.match(source, /permission:\s*"portfolio:full"/);
    assert.match(source, /action:\s*"PITCH_LAB_READ"/);
    assert.doesNotMatch(source, /\.set\(|\.del\(|pm:/, `${path} must stay read-only`);
  }
  assert.match(read("app/api/pitch-lab/reviews/[id]/route.ts"), /REVIEW_ID_RE\.test\(id\)/, "the review id is checked before it becomes a key");
  assert.ok([SNAPSHOT_KEY, REVIEW_INDEX_KEY, REVIEW_KEY_PREFIX].every((key) => key.startsWith("pitchlab:")));
});

// ─── Judgment (is the rating working?) ───────────────────────────────────────

test("the backend judgment block has exactly the fields the panel reads, and old 1-5 pitches get their own lens", async () => {
  const { buildPitchLabSnapshot } = await backendModule("lib/pitch-lab/dashboard-snapshot.js");
  const pitches = [1, 2, 3, 4, 5].map((c) => ({
    id: `pitch_${c}`, ticker: `T${c}`, conviction: c, pitchedAt: "2026-10-02T22:44:00.000Z",
    rationale: { thesis: "Legacy pitch on the original five point scale, long enough to validate.", risks: ["r"] },
  }));
  const outcomes = pitches.map((p) => ({ pitchId: p.id, horizonDays: 5, excessReturn: (p.conviction - 3) * 0.01, grossReturn: 0.01, gradedAt: "2026-10-12T22:45:00.000Z", entryDate: "2026-10-05", exitDate: "2026-10-12" }));
  const snapshot = (await buildPitchLabSnapshot({ pitches, outcomes, now: new Date("2026-10-13T15:00:00Z") })) as PitchLabSnapshot;
  const judgment = snapshot.judgment!;
  assert.deepEqual(Object.keys(judgment).sort(), ["evidenceBar", "lenses", "version"]);
  assert.deepEqual(Object.keys(judgment.lenses).sort(), ["conviction", "convictionLegacy", "mandateScore"]);

  const group: JudgmentGroup = { n: 0, meanExcess: null, medianExcess: null, hitRate: null, ratingMin: null, ratingMax: null };
  const blockSample: JudgmentBlock = {
    graded: 0, independentWeeks: 0, enoughEvidence: false, cutoff: null, higher: group, middle: group, lower: group, spread: null, rho: null,
    verdict: { label: "too_early", lean: null, headline: "", detail: "" },
  };
  const block = judgment.lenses.convictionLegacy.horizons["5"];
  assert.deepEqual(keys(block), keys(blockSample));
  assert.deepEqual(keys(block.higher), keys(group));
  assert.deepEqual(keys(block.verdict), keys(blockSample.verdict));
  assert.equal(block.graded, 5);
  assert.equal(block.verdict.label, "too_early", "5 pitches in one week is below the evidence bar");

  // The page opens on the lens with the most graded pitches (here the old scale) and hides lenses with nothing graded.
  assert.equal(defaultLens(judgment), "convictionLegacy");
  assert.ok(judgmentLenses(judgment).every((l) => Object.values(l.horizons).some((b) => b.graded > 0)));
  assert.equal(defaultHorizon(judgment.lenses.convictionLegacy, 30), 5, "with nothing clearing the bar, the horizon with the most graded wins");
});

test("Codex P2: the page opens on a verdict that is available, not on the longest horizon that is still too early", () => {
  const group: JudgmentGroup = { n: 5, meanExcess: 0, medianExcess: 0, hitRate: 0.5, ratingMin: 1, ratingMax: 2 };
  const block = (graded: number, weeks: number, enough: boolean): JudgmentBlock => ({
    graded, independentWeeks: weeks, enoughEvidence: enough, cutoff: 3, higher: group, middle: group, lower: group, spread: 0.01, rho: 0.1,
    verdict: { label: enough ? "working_both_ways" : "too_early", lean: "right", headline: "", detail: "" },
  });
  const lens = (id: "conviction" | "convictionLegacy" | "mandateScore", horizons: Record<string, JudgmentBlock>) => ({ id, label: id, unit: "/10", horizons });
  // 5d: 40 graded over 8 weeks (verdict available); 10d: 31 graded over only 7 weeks (still too early).
  const a = lens("convictionLegacy", { "5": block(40, 8, true), "10": block(31, 7, false) });
  assert.equal(defaultHorizon(a, 30), 5);
  // A lens with 31 graded / 7 weeks must not beat one that has cleared the bar, even with fewer pitches.
  const b = lens("mandateScore", { "5": block(60, 7, false) });
  const c = lens("conviction", { "5": block(30, 8, true) });
  const judgment = { version: "x", evidenceBar: { minGraded: 30, minWeeks: 8 }, lenses: { conviction: c, convictionLegacy: a, mandateScore: b } };
  assert.equal(defaultLens(judgment), "convictionLegacy", "most graded among the lenses that have a verdict");
  const onlyB = { ...judgment, lenses: { ...judgment.lenses, conviction: lens("conviction", {}), convictionLegacy: lens("convictionLegacy", {}) } };
  assert.equal(defaultLens(onlyB), "mandateScore", "falls back to most graded when nothing has a verdict");
});

test("the page helpers cope with a snapshot published before the judgment backend", () => {
  assert.equal(defaultLens(undefined), null);
  assert.deepEqual(judgmentLenses(undefined), []);
  assert.equal(defaultHorizon(undefined, 30), null);
});

// ─── Mandate Review: weekly table, chart, conclusion (2026-11-23) ───────────
import { defaultMatrixHorizon, fmtRho, isTrackedMetric, pointsFromBps, shapeLabel, shortMetricName, weekLabel, weightBars } from "../lib/pitch-lab";

test("a real backend review carries the top line, the weight table, the matrix and the conclusion the page renders", async () => {
  const { generateDemoData } = await backendModule("lib/pitch-lab/demo-data.js");
  const { analyzePitchLab } = await backendModule("lib/pitch-lab/analysis.js");
  const { generateMandateReview } = await backendModule("lib/pitch-lab/mandate-review.js");
  const { reviewScoring } = await backendModule("config/scoring/mandate-v2.js");
  const { weightChartBars } = await backendModule("lib/pitch-lab/weight-chart.js");
  const { pitches, outcomes } = generateDemoData({ now: new Date("2026-10-01T00:00:00Z") });
  const report = analyzePitchLab({ pitches, outcomes, now: new Date("2026-10-01T00:00:00Z"), options: { bootstrapIterations: 100 } });
  const review = JSON.parse(JSON.stringify(generateMandateReview(report, reviewScoring("agent-1"), { now: new Date("2026-10-02T23:40:00Z") }))) as MandateReview;
  assert.ok(review.summary?.headline);
  assert.ok(review.conclusion?.includes("config/scoring/mandate-v2.js"));
  // Nine weighted mandate metrics plus nine tracked at 0 points (category E).
  assert.equal(review.adjustments?.rows.length, 18);
  assert.equal(review.adjustments?.rows.filter((r) => isTrackedMetric(r.category)).length, 9);
  // Every metric has a short name on the page (no raw ids leak through).
  assert.ok(review.adjustments!.rows.every((r) => shortMetricName(r.metricId) !== r.metricId), "a metric id has no short name");
  // The page's bars are exactly the backend chart's bars.
  assert.deepEqual(weightBars(review.adjustments).map((b) => [b.id, b.keptPct, b.addedPct, b.removedPct]), weightChartBars(review.adjustments).map((b: { id: string; keptPct: number; addedPct: number; removedPct: number }) => [b.id, b.keptPct, b.addedPct, b.removedPct]));
  const bars = weightBars(review.adjustments);
  assert.equal(Math.round(bars.reduce((s, b) => s + b.keptPct + b.addedPct, 0)), 100);
  assert.equal(defaultMatrixHorizon(review.weeklyMatrix, 10), 10);
  const horizon = review.weeklyMatrix!.horizons.find((h) => h.horizonDays === 10)!;
  assert.equal(horizon.metrics.length, 18);
  assert.deepEqual([...new Set(horizon.metrics.map((m) => m.group))], ["mandate", "tracked"], "mandate rows come first, then tracked");
  assert.ok(horizon.metrics.every((m) => m.cells.length === horizon.weeks.length));
  // Shape check: one row per metric, and the page can label every one.
  assert.equal(review.shape?.horizonDays, 10);
  assert.equal(review.shape?.rows.length, 18);
  assert.ok(review.shape!.rows.every((r) => typeof shapeLabel(r) === "string" && shapeLabel(r).length > 0));
});

test("review formatting helpers", () => {
  assert.deepEqual([fmtRho(0.214), fmtRho(-0.18), fmtRho(0), fmtRho(null)], ["+0.21", "−0.18", "0.00", "n/a"]);
  assert.equal(weekLabel("2026-11-16"), "Nov 16");
  assert.equal(pointsFromBps(1550), "15.5");
  assert.equal(pointsFromBps(null), "—");
  assert.deepEqual(weightBars(undefined), []);
  assert.equal(defaultMatrixHorizon({ horizons: [{ horizonDays: 5, graded: 1, weeks: [], metrics: [] }] }, 10), 5);
  assert.equal(defaultMatrixHorizon(null), null);
  assert.equal(shapeLabel({ status: "checked", shape: "falling" }), "Looks backwards");
  assert.equal(shapeLabel({ status: "checked", shape: "sweet_spot", unconfirmed: true }), "Sweet spot, not confirmed at the other period");
  assert.equal(shapeLabel({ status: "not_enough_data", shape: null }), "Needs more pitches");
  assert.equal(shapeLabel({ status: "not_checked", shape: null }), "Not checked (fixed bands)");
});
