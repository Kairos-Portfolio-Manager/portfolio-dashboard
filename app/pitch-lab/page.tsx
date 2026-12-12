"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import { DefRow, Footnote, Hatch, Metric, MetricStrip, Nil, Panel, PanelHead, RailBlock, ScreenGrid, Status } from "@/components/chrome";
import { JudgmentPanel } from "@/components/pitch-lab/JudgmentPanel";
import { PitchLabNav } from "@/components/pitch-lab/PitchLabNav";
import { ScoreBar, ScoreBreakdown, ScoreFigure } from "@/components/pitch-lab/ScoreBreakdown";
import {
  JUDGMENT_TONE, REVIEW_STATUS_LABEL, defaultHorizon, defaultLens, fmtDate, fmtET, judgmentLenses, pct, performerCompanyNote, periodLabel, repeatedPerformerTickers, score10, timeUntil, upcomingReviewAt,
  type LatestPitch, type Performer, type PitchLabSnapshot, type RecentPitch, type ReviewIndexEntry,
} from "@/lib/pitch-lab";

interface ApiResponse {
  snapshot: PitchLabSnapshot | null;
  reviews: ReviewIndexEntry[];
}

// ─── Status strip ────────────────────────────────────────────────────────────

function StatusStrip({ snapshot }: { snapshot: PitchLabSnapshot }) {
  const review = upcomingReviewAt(snapshot.schedule?.nextMandateReviewAt);
  const judgment = snapshot.judgment;
  const lens = judgmentLenses(judgment).find((l) => l.id === defaultLens(judgment));
  const horizon = defaultHorizon(lens, judgment?.evidenceBar.minGraded ?? 30);
  const block = lens && horizon != null ? lens.horizons[String(horizon)] : null;
  const tone = block ? JUDGMENT_TONE[block.verdict.label] : "muted";
  const bar = judgment?.evidenceBar ?? snapshot.evidenceBar;
  return (
    <MetricStrip columns={4}>
      <Metric
        label="Pitches"
        value={snapshot.program.totalPitches}
        sub={snapshot.program.firstPitchDate ? `since ${fmtDate(snapshot.program.firstPitchDate)} · ${snapshot.program.distinctTickers} tickers` : "none yet"}
      />
      <Metric
        label={block && horizon != null ? `Rating verdict · ${horizon} days` : "Rating verdict"}
        value={block ? block.verdict.headline : <Nil />}
        muted={!block || tone === "muted"}
        tone={tone === "pos" ? "pos" : tone === "neg" ? "neg" : undefined}
        sub={block ? `${lens?.label.replace(" (original 1-5 scale)", " (old 1–5)")} · ${block.verdict.lean === "right" ? "leaning right" : block.verdict.lean === "wrong" ? "leaning wrong" : block.verdict.lean === "flat" ? "no lean" : "nothing to compare"}` : "waiting for the updated backend"}
      />
      <Metric
        label="Evidence so far"
        value={block ? `${block.graded} graded` : <Nil />}
        muted={!block}
        sub={block ? `${block.independentWeeks} of ${bar.minWeeks} independent weeks · need ${bar.minGraded} graded` : undefined}
      />
      <Metric label="Next review" value={review ? fmtET(review).split(" · ")[0] : <Nil />} sub={review ? `${fmtET(review).split(" · ")[1]} · ${timeUntil(review)}` : undefined} />
    </MetricStrip>
  );
}

// ─── Best and worst pitches ──────────────────────────────────────────────────

function PerformerTable({ title, rows, empty }: { title: string; rows: Performer[]; empty: string }) {
  const repeats = repeatedPerformerTickers(rows);
  const companyNote = performerCompanyNote(rows);
  return (
    <Panel>
      <PanelHead title={title} caption={companyNote ?? undefined} />
      {rows.length ? (
        <table className="pm-table">
          <thead>
            <tr>
              <th className="pm-num-cell">#</th>
              <th>Ticker</th>
              <th>Invested</th>
              <th className="pm-num-cell">Held</th>
              <th className="pm-num-cell" title="The stock's own price change, before costs. This is what the list is ranked by.">Raw return</th>
              <th className="pm-num-cell" title="Return versus SPY after costs over the same holding period. This is the figure the scoreboard and Recent pitches use.">vs SPY</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.ticker}-${r.pitchDate}-${r.horizonDays}`}>
                <td className="pm-num-cell" style={{ color: "var(--muted)" }}>{i + 1}</td>
                <td className="font-medium" style={{ color: "var(--ink)" }}>
                  {r.ticker}
                  {repeats.has(r.ticker) && (
                    <span className="pm-label ml-1.5" title="This company was pitched on more than one day; each pitch is ranked separately.">repeat</span>
                  )}
                </td>
                <td className="pm-num" title={`Pitched ${fmtDate(r.pitchDate)}`}>{fmtDate(r.entryDate ?? r.pitchDate)}</td>
                <td className="pm-num-cell" style={{ color: "var(--muted)" }}>{r.horizonDays}d</td>
                <td className="pm-num-cell">
                  <Status tone={r.rawReturn == null ? "muted" : r.rawReturn > 0 ? "pos" : r.rawReturn < 0 ? "neg" : "muted"}>
                    {pct(r.rawReturn, { signed: true })}
                  </Status>
                </td>
                <td className="pm-num-cell">
                  <Status tone={r.excessReturn == null ? "muted" : r.excessReturn > 0 ? "pos" : r.excessReturn < 0 ? "neg" : "muted"}>
                    {pct(r.excessReturn, { signed: true })}
                  </Status>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="p-6">
          <Hatch title={empty} />
        </div>
      )}
    </Panel>
  );
}

function BestAndWorst({ snapshot }: { snapshot: PitchLabSnapshot }) {
  const p = snapshot.performers;
  if (!p) {
    return (
      <Panel>
        <div className="p-6">
          <Hatch title="Best and worst pitches" note="Rankings appear after the next snapshot from the updated backend." />
        </div>
      </Panel>
    );
  }
  const none = p.ranked ? "Not enough pitches yet" : "No pitch has finished a holding period yet";
  return (
    <div className="space-y-px">
      <div className="grid gap-px md:grid-cols-2">
        <PerformerTable title="Top 5 pitches" rows={p.best} empty={none} />
        <PerformerTable title="Worst 5 pitches" rows={p.worst} empty={none} />
      </div>
      <p className="pm-label px-[18px] py-2">
        Ranked by raw return: the stock&apos;s own price change, before costs and without comparing to {snapshot.benchmark}, over the
        longest holding period that pitch has finished ({[...snapshot.horizons].sort((a, b) => a - b).join(", ")} trading days), so
        pitches held for different lengths are mixed in one list. The vs {snapshot.benchmark} column is the after-cost figure the
        rest of this page uses, so the two can disagree. Invested = the first close after the pitch. {p.ranked} pitch{p.ranked === 1 ? "" : "es"} ranked
        so far, as of {fmtDate(snapshot.generatedAt)}.
      </p>
    </div>
  );
}

// ─── Latest pitches ──────────────────────────────────────────────────────────

function LatestPitchRow({ pitch }: { pitch: LatestPitch }) {
  const [open, setOpen] = useState(false);
  const s = pitch.mandateScore;
  return (
    <Fragment>
      <tr onClick={() => setOpen((v) => !v)} style={{ cursor: "pointer" }} aria-expanded={open}>
        <td className="font-medium" style={{ color: "var(--ink)" }}>
          <span className="mr-1.5" style={{ color: "var(--muted)" }}>{open ? "▾" : "▸"}</span>
          {pitch.ticker}
        </td>
        <td className="pm-num-cell">
          <ScoreFigure score={s.score} metricsScored={s.metricsScored} metricsTotal={s.metricsTotal} />
        </td>
        <td style={{ width: 140 }}>{s.score == null ? <Nil /> : <ScoreBar categories={s.categories} />}</td>
        <td className="pm-num-cell">
          {pitch.conviction}
          <span style={{ color: "var(--muted)" }}>/{pitch.convictionScale}</span>
        </td>
        <td className="pm-prose-cell" style={{ color: "var(--ink-2)" }}>{pitch.thesis}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} style={{ background: "var(--panel-alt)", padding: "14px 18px 18px 32px" }}>
            <ScoreBreakdown score={s} />
            {pitch.risk && (
              <p className="mt-3 text-xs" style={{ color: "var(--ink-2)" }}>
                <span className="pm-label mr-2">Main risk</span>
                {pitch.risk}
              </p>
            )}
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function LatestPitches({ snapshot }: { snapshot: PitchLabSnapshot }) {
  const latest = snapshot.latest;
  return (
    <Panel>
      <PanelHead
        title="Latest pitches"
        caption={latest.date ? `${fmtDate(latest.date)} · ${latest.pitched} pitched${latest.dropped ? ` · ${latest.dropped} dropped` : ""}` : undefined}
        right={<span className="pm-label">Click a pitch for its score breakdown</span>}
      />
      {latest.pitches.length ? (
        <table className="pm-table">
          <thead>
            <tr>
              <th>Ticker</th>
              <th className="pm-num-cell">Mandate /10</th>
              <th>A · B · C · D</th>
              <th className="pm-num-cell">Conviction</th>
              <th>Thesis</th>
            </tr>
          </thead>
          <tbody>
            {latest.pitches.map((p) => (
              <LatestPitchRow key={p.ticker} pitch={p} />
            ))}
          </tbody>
        </table>
      ) : (
        <div className="p-6">
          <Hatch title="No pitches yet" />
        </div>
      )}
    </Panel>
  );
}

// ─── Recent pitches with results ─────────────────────────────────────────────

function Excess({ value }: { value: number | null }) {
  if (value == null) return <span style={{ color: "var(--disabled)" }}>pending</span>;
  return <Status tone={value > 0 ? "pos" : value < 0 ? "neg" : "muted"}>{pct(value, { signed: true })}</Status>;
}

function RecentPitches({ snapshot }: { snapshot: PitchLabSnapshot }) {
  const horizons = [...snapshot.horizons].sort((a, b) => a - b);
  const rows: RecentPitch[] = snapshot.recent ?? [];
  if (!rows.length) return null;
  return (
    <Panel>
      <PanelHead title="Recent pitches" caption={`Return vs ${snapshot.benchmark} after costs, at each holding period`} />
      <table className="pm-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Ticker</th>
            <th className="pm-num-cell">Mandate /10</th>
            <th className="pm-num-cell">Conviction</th>
            {horizons.map((h) => (
              <th key={h} className="pm-num-cell">{h}d</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.date}-${r.ticker}-${i}`}>
              <td className="pm-num" style={{ color: "var(--muted)" }}>{fmtDate(r.date)}</td>
              <td className="font-medium" style={{ color: "var(--ink)" }}>{r.ticker}</td>
              <td className="pm-num-cell">
                <ScoreFigure score={r.mandateScore} metricsScored={r.metricsScored} metricsTotal={r.metricsTotal} />
              </td>
              <td className="pm-num-cell">
                {r.conviction}
                <span style={{ color: "var(--muted)" }}>/{r.convictionScale}</span>
              </td>
              {horizons.map((h) => (
                <td key={h} className="pm-num-cell">
                  <Excess value={r.excessReturn?.[String(h)] ?? null} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

// ─── Rail ────────────────────────────────────────────────────────────────────

function Rail({ snapshot, reviews }: { snapshot: PitchLabSnapshot | null; reviews: ReviewIndexEntry[] }) {
  const latestReview = reviews[0] ?? null;
  return (
    <>
      <RailBlock title="Reviews" right={<Link href="/pitch-lab/reviews" className="pm-label" style={{ color: "var(--link)" }}>Mandate Review →</Link>}>
        <DefRow label="Next Mandate Review">{fmtET(upcomingReviewAt(snapshot?.schedule?.nextMandateReviewAt))}</DefRow>
        <DefRow label="Next weekly report">{fmtET(snapshot?.schedule?.nextWeeklyReportAt)}</DefRow>
        <DefRow label="Latest review">
          {latestReview ? (
            <Link href={`/pitch-lab/reviews/${latestReview.id}`} style={{ color: "var(--link)" }}>
              {periodLabel(latestReview.period)} · {REVIEW_STATUS_LABEL[latestReview.status] ?? latestReview.status}
            </Link>
          ) : (
            "None yet"
          )}
        </DefRow>
      </RailBlock>
      {snapshot && (
        <RailBlock title="Program">
          <DefRow label="First pitch">{fmtDate(snapshot.program.firstPitchDate)}</DefRow>
          <DefRow label="Last pitch">{fmtDate(snapshot.program.lastPitchDate)}</DefRow>
          <DefRow label="Pitch days">{snapshot.program.pitchDays}</DefRow>
          <DefRow label="Avg Mandate Score">{snapshot.program.avgMandateScore == null ? "—" : `${score10(snapshot.program.avgMandateScore)}/10`}</DefRow>
          <DefRow label="Evidence bar">
            {snapshot.evidenceBar.minGraded} graded · {snapshot.evidenceBar.minWeeks} weeks
          </DefRow>
        </RailBlock>
      )}
      <RailBlock title="Reading the scores" grow>
        <Footnote label="Mandate Score /10">
          The mandate&apos;s points table (A revenue 2.5 · B earnings 3 · C profitability, valuation, balance sheet 3 · D ownership 1.5),
          applied by code to each pitch&apos;s industry-peer ranks. Metrics that could not be ranked are left out and the score is
          rescaled over the rest; the small figure beside it is how many of the 9 metrics were scored. The bar shows points earned
          (dark), scorable but not earned (grey), and not scorable (light).
        </Footnote>
        <Footnote label="Conviction /10">
          The model&apos;s own judgement on a fixed 1–10 rubric. It never sees the Mandate Score. Pitches before the switch keep
          their original 1–5 rating and are never rescaled.
        </Footnote>
        {snapshot && <Footnote label="As of">{fmtDate(snapshot.generatedAt)}</Footnote>}
      </RailBlock>
    </>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function PitchLabStatusPage() {
  const [data, setData] = useState<ApiResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/pitch-lab");
      const body = (await res.json()) as ApiResponse & { error?: string };
      if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
      setData(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Pitch Lab data");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <>
        <PitchLabNav />
        <div className="p-8">
          <Hatch title="Pitch Lab unavailable" note={error} />
        </div>
      </>
    );
  }

  if (!data) {
    return (
      <>
        <PitchLabNav />
        <div className="p-8">
          <Hatch title="Loading…" />
        </div>
      </>
    );
  }

  const { snapshot, reviews } = data;
  return (
    <>
      <PitchLabNav />
      {snapshot && <StatusStrip snapshot={snapshot} />}
      <ScreenGrid
        main={
          snapshot ? (
            <div className="space-y-px">
              <JudgmentPanel snapshot={snapshot} />
              <BestAndWorst snapshot={snapshot} />
              <LatestPitches snapshot={snapshot} />
              <RecentPitches snapshot={snapshot} />
            </div>
          ) : (
            <div className="p-6">
              <Hatch title="No Pitch Lab snapshot yet" note="The snapshot is published after each evening's pitch and grading cycle." />
            </div>
          )
        }
        rail={<Rail snapshot={snapshot} reviews={reviews} />}
      />
    </>
  );
}
