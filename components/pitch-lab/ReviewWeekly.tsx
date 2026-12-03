"use client";

import { useState, type ReactNode } from "react";
import { Panel, PanelHead, Status } from "@/components/chrome";
import {
  defaultMatrixHorizon, fmtRho, isTrackedMetric, pointsFromBps, shapeLabel, shortMetricName, weekLabel, weightBars,
  type AdjustmentRow, type MandateReview, type ReviewAdjustments, type ReviewShape, type WeeklyMatrix,
} from "@/lib/pitch-lab";

const BLUE = "#346edc";
const GREEN = "var(--pos)";
const RED = "var(--neg)";

/** The plain-words top line of the review. */
export function ReviewTopLine({ review }: { review: MandateReview }) {
  if (!review.summary) return null;
  return (
    <Panel>
      <div className="p-5">
        <p className="pm-label mb-2">This week in plain words</p>
        <p className="text-base font-semibold" style={{ color: "var(--ink)" }}>{review.summary.headline}</p>
        {review.summary.lines.length > 0 && (
          <ul className="mt-3 space-y-2 text-sm leading-6" style={{ color: "var(--ink-2)" }}>
            {review.summary.lines.map((line) => <li key={line}>• {line}</li>)}
          </ul>
        )}
      </div>
    </Panel>
  );
}

/** Bars per metric, % of the mandate: blue kept, green added, red removed. */
export function WeightChart({ adjustments }: { adjustments: ReviewAdjustments }) {
  const bars = weightBars(adjustments);
  if (!bars.length) return null;
  // 18 metrics: give each bar ~70px so the names stay readable; the panel scrolls on phones.
  const width = Math.max(900, 110 + bars.length * 70);
  const height = 360;
  const pad = { left: 48, right: 12, top: 36, bottom: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const maxPct = Math.max(5, Math.ceil(Math.max(...bars.map((b) => Math.max(b.currentPct, b.suggestedPct))) / 5) * 5);
  const y = (pct: number) => pad.top + plotH - (pct / maxPct) * plotH;
  const slot = plotW / bars.length;
  const barW = Math.min(56, slot * 0.6);
  const ticks = Array.from({ length: maxPct / 5 + 1 }, (_, i) => i * 5);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Mandate weights: kept, added and removed per metric">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="var(--rule)" strokeWidth={1} />
          <text x={pad.left - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">{t}%</text>
        </g>
      ))}
      {bars.map((bar, i) => {
        const x = pad.left + slot * i + (slot - barW) / 2;
        const top = Math.max(bar.currentPct, bar.suggestedPct);
        const delta = bar.suggestedPct - bar.currentPct;
        return (
          <g key={bar.id}>
            <title>{`${bar.name}: ${bar.currentPct}% → ${bar.suggestedPct}%`}</title>
            <rect x={x} y={y(bar.keptPct)} width={barW} height={(bar.keptPct / maxPct) * plotH} fill={BLUE} />
            {bar.addedPct > 0 && <rect x={x} y={y(bar.suggestedPct)} width={barW} height={(bar.addedPct / maxPct) * plotH} fill={GREEN} />}
            {bar.removedPct > 0 && <rect x={x} y={y(bar.currentPct)} width={barW} height={(bar.removedPct / maxPct) * plotH} fill={RED} />}
            <text x={x + barW / 2} y={y(top) - (delta ? 18 : 6)} textAnchor="middle" fontSize={11} fill="var(--ink)">{Number(bar.suggestedPct.toFixed(2))}%</text>
            {delta !== 0 && (
              <text x={x + barW / 2} y={y(top) - 5} textAnchor="middle" fontSize={11} fontWeight={600} fill={delta > 0 ? GREEN : RED}>
                {delta > 0 ? "+" : "−"}{Number(Math.abs(delta).toFixed(2))}
              </text>
            )}
            {splitName(bar.name).map((part, k) => (
              <text key={part} x={pad.left + slot * i + slot / 2} y={height - pad.bottom + 18 + k * 13} textAnchor="middle" fontSize={11} fill="var(--ink-2)">{part}</text>
            ))}
          </g>
        );
      })}
      <g fontSize={11} fill="var(--ink-2)">
        <rect x={pad.left} y={8} width={12} height={12} fill={BLUE} /><text x={pad.left + 18} y={18}>Kept</text>
        <rect x={pad.left + 70} y={8} width={12} height={12} fill={GREEN} /><text x={pad.left + 88} y={18}>Added</text>
        <rect x={pad.left + 150} y={8} width={12} height={12} fill={RED} /><text x={pad.left + 168} y={18}>Removed</text>
        <text x={width - pad.right} y={height - 12} textAnchor="end" fill="var(--muted)">Blue + green = proposed 100%. Blue + red = today.</text>
      </g>
    </svg>
  );
}

/** Two lines at most, split at the space nearest the middle. */
function splitName(name: string): string[] {
  if (name.length <= 10 || !name.includes(" ")) return [name];
  const spaces = [...name.matchAll(/ /g)].map((m) => m.index ?? 0);
  const at = spaces.reduce((best, i) => (Math.abs(i - name.length / 2) < Math.abs(best - name.length / 2) ? i : best), spaces[0]);
  return [name.slice(0, at), name.slice(at + 1)];
}

function changeText(row: AdjustmentRow): string {
  if (row.changeBps === 0) return row.direction === "unavailable" ? "no data yet" : "no change";
  return `${row.changeBps > 0 ? "+" : "−"}${pointsFromBps(Math.abs(row.changeBps))} pts`;
}

function whyText(row: AdjustmentRow, rows: AdjustmentRow[]): string {
  const other = row.forcedAgainst ? shortMetricName(row.forcedAgainst, rows.find((r) => r.metricId === row.forcedAgainst)?.label) : null;
  if (row.basis === "forced_weekly_tilt") return row.direction === "more" ? `weekly tilt: better than ${other} so far` : `weekly tilt: worse than ${other} so far`;
  if (row.basis === "aggregate_positive") return "went with better results";
  if (row.basis === "aggregate_negative") return "went with worse results: check its direction";
  if (row.basis === "weaker_than_other_metrics") return "clearly weaker than the other metrics";
  if (row.basis === "offset") return "keeps its category total";
  if (row.basis === "tracked_tilt") return `tracked metric earning weight, funded by ${shortMetricName(row.fundedBy ?? "", rows.find((r) => r.metricId === row.fundedBy)?.label)}`;
  if (row.basis === "funds_tracked_metric") return `gives weight to ${shortMetricName(row.fundsMetric ?? "", rows.find((r) => r.metricId === row.fundsMetric)?.label)} (weakest weighted metric)`;
  if (row.basis === "already_zero") return "worked against returns, already at 0";
  if (row.basis === "no_data") return "no data yet";
  return "no clear effect yet";
}

/** The chart plus the exact weight table. */
export function WeightChanges({ adjustments }: { adjustments: ReviewAdjustments }) {
  return (
    <Panel>
      <PanelHead title="Proposed weight changes" caption={`% of the 100-point mandate, read from ${adjustments.horizonDays}-day results. Suggestions only.`} />
      <div className="overflow-x-auto px-4 pt-3" style={{ borderTop: "1px solid var(--rule)" }}>
        <div style={{ minWidth: 720 }}><WeightChart adjustments={adjustments} /></div>
      </div>
      <table className="w-full border-collapse text-xs" style={{ borderTop: "1px solid var(--rule)" }}>
        <thead>
          <tr style={{ background: "var(--panel-alt)", borderBottom: "1px solid var(--rule-head)" }}>
            <th className="px-4 py-2 text-left pm-label">Metric</th>
            <th className="px-4 py-2 text-right pm-label">Today (pts)</th>
            <th className="px-4 py-2 text-right pm-label">Change</th>
            <th className="px-4 py-2 text-right pm-label">Proposed (pts)</th>
            <th className="px-4 py-2 text-left pm-label">Why</th>
            <th className="px-4 py-2 text-right pm-label">Correlation</th>
          </tr>
        </thead>
        <tbody>
          {adjustments.rows.map((row) => (
            <tr key={row.metricId} style={{ borderBottom: "1px solid var(--rule-row)" }}>
              <td className="px-4 py-2">
                <span className="font-medium">{shortMetricName(row.metricId, row.label)}</span> <span className="pm-label ml-1">{row.category}</span>
                {isTrackedMetric(row.category) && <span className="pm-label ml-1" style={{ color: "var(--muted)" }}>tracked</span>}
              </td>
              <td className="px-4 py-2 text-right pm-num">{pointsFromBps(row.currentBps)}</td>
              <td className="px-4 py-2 text-right pm-num">
                <Status tone={row.changeBps > 0 ? "pos" : row.changeBps < 0 ? "neg" : "muted"}>{changeText(row)}</Status>
              </td>
              <td className="px-4 py-2 text-right pm-num">{pointsFromBps(row.suggestedBps)}</td>
              <td className="px-4 py-2" style={{ color: "var(--ink-2)" }}>{whyText(row, adjustments.rows)}</td>
              <td className="px-4 py-2 text-right pm-num">{fmtRho(row.evidence?.aggregateRho)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

/** Metric × week: correlation with beating SPY, one column per entry week, then all weeks. */
export function WeeklyMatrixTable({ matrix, preferred }: { matrix: WeeklyMatrix; preferred: number }) {
  const [horizonDays, setHorizonDays] = useState<number | null>(defaultMatrixHorizon(matrix, preferred));
  const horizon = matrix.horizons.find((h) => h.horizonDays === horizonDays);
  if (!horizon) return null;
  const cellStyle = (rho: number | null, significant: boolean) => ({
    color: rho == null ? "var(--muted)" : rho > 0 ? "var(--pos)" : rho < 0 ? "var(--neg)" : "var(--ink-2)",
    fontWeight: significant ? 700 : 400,
  });
  return (
    <Panel>
      <PanelHead
        title="Weekly correlation with beating SPY"
        caption="+ means the metric worked. Week = when the pitches entered. Bold = clear on its own; the All weeks column decides."
        right={
          <div className="flex gap-1">
            {matrix.horizons.map((h) => (
              <button key={h.horizonDays} type="button" onClick={() => setHorizonDays(h.horizonDays)} className="pm-label px-2 py-1"
                style={{ border: "1px solid var(--rule)", background: h.horizonDays === horizonDays ? "var(--panel-alt)" : "transparent" }}>
                {h.horizonDays}-day
              </button>
            ))}
          </div>
        }
      />
      <div className="overflow-x-auto" style={{ borderTop: "1px solid var(--rule)" }}>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr style={{ background: "var(--panel-alt)", borderBottom: "1px solid var(--rule-head)" }}>
              <th className="px-3 py-2 text-left pm-label">Metric</th>
              {horizon.weeks.map((w) => (
                <th key={w.week} className="px-3 py-2 text-right pm-label whitespace-nowrap">
                  Week of {weekLabel(w.weekStart)}
                  <div style={{ color: "var(--muted)", fontWeight: 400 }}>{w.graded} graded</div>
                </th>
              ))}
              <th className="px-3 py-2 text-right pm-label">All weeks</th>
              <th className="px-3 py-2 text-right pm-label">Weeks positive</th>
            </tr>
          </thead>
          <tbody>
            {horizon.metrics.map((m, i) => (
              <MatrixRowGroup key={m.id} label={groupHeading(m.group, horizon.metrics[i - 1]?.group, i)} span={horizon.weeks.length + 3}>
              <tr style={{ borderBottom: "1px solid var(--rule-row)" }}>
                <td className="px-3 py-2 font-medium whitespace-nowrap">{shortMetricName(m.id, m.label)}</td>
                {m.cells.map((cell) => (
                  <td key={cell.week} className="px-3 py-2 text-right pm-num" style={cellStyle(cell.rho, cell.significant)} title={`${cell.n} pitches`}>
                    {fmtRho(cell.rho)}
                  </td>
                ))}
                <td className="px-3 py-2 text-right pm-num" style={{ ...cellStyle(m.aggregate.rho, false), fontWeight: 700 }} title={`${m.aggregate.n} pitches`}>{fmtRho(m.aggregate.rho)}</td>
                <td className="px-3 py-2 text-right pm-num">{m.weeksUsed ? `${m.weeksPositive} of ${m.weeksUsed}` : "—"}</td>
              </tr>
              </MatrixRowGroup>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function groupHeading(group: string | undefined, previous: string | undefined, index: number): string | null {
  const g = group ?? "mandate";
  if (index > 0 && g === (previous ?? "mandate")) return null;
  return g === "tracked" ? "Tracked metrics: 0 pts today (category E)" : "Mandate metrics";
}

function MatrixRowGroup({ label, span, children }: { label: string | null; span: number; children: ReactNode }) {
  return (
    <>
      {label && (
        <tr style={{ background: "var(--panel-alt)", borderBottom: "1px solid var(--rule-row)" }}>
          <td colSpan={span} className="px-3 py-1 pm-label">{label}</td>
        </tr>
      )}
      {children}
    </>
  );
}

/** Shape check: is each metric read on the right scale (direction, sweet spot, band thresholds)? */
export function ShapeCheck({ shape }: { shape: ReviewShape }) {
  return (
    <Panel>
      <PanelHead
        title="Shape check"
        caption={`How a metric is scored, not how much it counts. ${shape.horizonDays}-day results; a finding must agree at another holding period. Each is a mandate change for you to approve.`}
      />
      <div className="px-4 py-3 text-sm leading-6" style={{ borderTop: "1px solid var(--rule)", color: "var(--ink-2)" }}>
        {shape.findings.length ? (
          <ul className="space-y-2">
            {shape.findings.flatMap((f) => [f.suggestion, f.bandNote ? `${f.bandNote}.` : null].filter(Boolean)).map((line) => <li key={line}>• {line}</li>)}
          </ul>
        ) : (
          <p>No scale changes suggested. {shape.checked} metrics checked, {shape.notEnoughData} need more pitches.</p>
        )}
      </div>
      <table className="w-full border-collapse text-xs" style={{ borderTop: "1px solid var(--rule)" }}>
        <thead>
          <tr style={{ background: "var(--panel-alt)", borderBottom: "1px solid var(--rule-head)" }}>
            <th className="px-4 py-2 text-left pm-label">Metric</th>
            <th className="px-4 py-2 text-left pm-label">Result</th>
          </tr>
        </thead>
        <tbody>
          {shape.rows.map((row) => (
            <tr key={row.metricId} style={{ borderBottom: "1px solid var(--rule-row)" }}>
              <td className="px-4 py-2">
                <span className="font-medium">{shortMetricName(row.metricId, row.label)}</span>
                {row.group === "tracked" && <span className="pm-label ml-1" style={{ color: "var(--muted)" }}>tracked</span>}
              </td>
              <td className="px-4 py-2">
                <Status tone={row.status !== "checked" || row.unconfirmed ? "muted" : row.shape === "falling" ? "neg" : row.shape === "sweet_spot" ? "warn" : row.shape === "rising" ? "pos" : "muted"}>{shapeLabel(row)}</Status>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

/** The paste-ready conclusion, with a copy button. */
export function ReviewConclusion({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Panel>
      <PanelHead
        title="Conclusion to paste into Claude"
        caption="Copy, paste into Claude, and it makes the reviewed code change. Nothing changes on its own."
        right={<button type="button" onClick={copy} className="pm-label px-3 py-1" style={{ border: "1px solid var(--rule)" }}>{copied ? "Copied" : "Copy"}</button>}
      />
      <pre className="whitespace-pre-wrap px-4 py-3 text-xs leading-5" style={{ borderTop: "1px solid var(--rule)", color: "var(--ink-2)" }}>{text}</pre>
    </Panel>
  );
}
