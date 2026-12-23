import { useRef, useState, useEffect, useCallback } from "react";
import { cn } from "@/lib/utils";
import { parseServerTime } from "@/lib/server-time";
import { formatTimestamp, pickXTicks } from "./x-ticks";

export interface LineChartSeries {
  key: string;
  label: string;
  /** CSS color string or var(--...) */
  color: string;
  data: Array<number | null>;
  /** SVG dash pattern, to tell lines apart without color. */
  dash?: string;
}

interface LineChartProps {
  series: LineChartSeries[];
  timestamps: string[];
  domain: [number, number];
  yFormatter?: (v: number) => string;
  timeLocale?: string;
  hourCycle?: "h12" | "h23";
  height?: number;
  className?: string;
  /** Writes each series' label where its line ends, if there is room. */
  endLabels?: boolean;
}

const Y_LABEL_MIN = 44;
const X_LABEL_H = 20;
const TOP_PAD = 6;
const TICK_COUNT = 5;
const END_LABEL_H = 14;
const END_LABEL_CHARS = 14;
// Narrower than this and the names would take over the plot; the legend stays.
const END_LABELS_MIN_WIDTH = 480;

/**
 * Keeps labels at least `gap` apart and inside 0 to `height`, moving them as
 * little as it can from where they want to be.
 */
export function spreadLabels(
  wanted: number[],
  gap: number,
  height: number,
): number[] {
  const order = wanted.map((_, i) => i).sort((a, b) => wanted[a] - wanted[b]);
  const out = [...wanted];
  let floor = 0;
  for (const i of order) {
    out[i] = Math.max(wanted[i], floor);
    floor = out[i] + gap;
  }
  let ceiling = height;
  for (const i of [...order].reverse()) {
    out[i] = Math.min(out[i], ceiling);
    ceiling = out[i] - gap;
  }
  return out;
}

/**
 * Heights for the labels at the line ends. Only labels close enough across
 * the chart to run into each other push each other apart.
 */
export function placeEndLabels(
  ends: Array<{ x: number; y: number }>,
  width: number,
  height: number,
): number[] {
  const order = ends.map((_, i) => i).sort((a, b) => ends[a].x - ends[b].x);
  const out = ends.map((end) => end.y);
  let group: number[] = [];
  const flush = () => {
    spreadLabels(
      group.map((i) => ends[i].y),
      END_LABEL_H,
      height,
    ).forEach((y, at) => (out[group[at]] = y));
    group = [];
  };
  for (const i of order) {
    if (group.length && ends[i].x - ends[group[group.length - 1]].x >= width)
      flush();
    group.push(i);
  }
  flush();
  return out;
}

const shortLabel = (label: string) =>
  label.length > END_LABEL_CHARS
    ? `${label.slice(0, END_LABEL_CHARS - 1)}\u2026`
    : label;

function valToY(v: number, drawH: number, domain: [number, number]): number {
  const [lo, hi] = domain;
  const range = hi === lo ? 1 : hi - lo;
  return (
    TOP_PAD + drawH - ((Math.min(hi, Math.max(lo, v)) - lo) / range) * drawH
  );
}

/**
 * Where each point sits across the chart, 0 to 1, by its time. Points
 * without a usable time fall back to even spacing.
 */
export function pointPositions(timestamps: string[], count: number): number[] {
  const even = () =>
    Array.from({ length: count }, (_, i) => i / Math.max(1, count - 1));
  if (timestamps.length !== count || count < 2) return even();
  const times = timestamps.map((ts) => parseServerTime(ts).getTime());
  const first = times[0];
  const span = times[count - 1] - first;
  if (!(span > 0) || times.some((time) => !Number.isFinite(time)))
    return even();
  return times.map((time) => (time - first) / span);
}

/**
 * Indexes where a new line starts because samples stopped for a while:
 * a step over three times the usual one shows as a gap, not a straight line.
 */
export function gapStarts(positions: number[]): Set<number> {
  const steps = positions
    .slice(1)
    .map((x, i) => x - positions[i])
    .filter((step) => step > 0)
    .sort((a, b) => a - b);
  const gaps = new Set<number>();
  if (steps.length < 3) return gaps;
  const usual = steps[Math.floor(steps.length / 2)];
  for (let i = 1; i < positions.length; i++)
    if (positions[i] - positions[i - 1] > usual * 3) gaps.add(i);
  return gaps;
}

export function buildLinePath(
  data: Array<number | null>,
  w: number,
  drawH: number,
  domain: [number, number],
  positions = pointPositions([], data.length),
  gaps: Set<number> = new Set(),
): string {
  const parts: string[] = [];
  let inSeg = false;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v == null) {
      inSeg = false;
      continue;
    }
    if (gaps.has(i)) inSeg = false;
    const x = (positions[i] ?? 0) * w;
    const y = valToY(v, drawH, domain);
    parts.push(
      inSeg
        ? `L${x.toFixed(1)},${y.toFixed(1)}`
        : `M${x.toFixed(1)},${y.toFixed(1)}`,
    );
    inSeg = true;
    const next = i + 1;
    // A sample with nothing on either side still shows, as a dot.
    if (
      parts[parts.length - 1].startsWith("M") &&
      (data[next] == null || gaps.has(next))
    )
      parts.push("h0");
  }
  return parts.join(" ");
}

/** The point nearest to a spot across the chart, 0 to 1. */
function nearestIndex(positions: number[], at: number): number {
  let best = 0;
  for (let i = 1; i < positions.length; i++)
    if (Math.abs(positions[i] - at) < Math.abs(positions[best] - at)) best = i;
  return best;
}

export function LineChart({
  series,
  timestamps,
  domain,
  yFormatter = (v) => String(v),
  timeLocale,
  hourCycle,
  height = 160,
  className,
  endLabels = false,
}: LineChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [tooltip, setTooltip] = useState<{ x: number; index: number } | null>(
    null,
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) =>
      setWidth(entries[0].contentRect.width),
    );
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const yTicks = (() => {
    const [lo, hi] = domain;
    const step = (hi - lo) / (TICK_COUNT - 1);
    return Array.from({ length: TICK_COUNT }, (_, i) => lo + i * step);
  })();

  // Wide enough for the longest tick label, like "1.5 KiB/s".
  const yLabelW = Math.max(
    Y_LABEL_MIN,
    Math.max(...yTicks.map((tick) => yFormatter(tick).length)) * 6 + 12,
  );
  const showEndLabels = endLabels && width >= END_LABELS_MIN_WIDTH;
  const endLabelW = showEndLabels
    ? Math.max(...series.map((s) => shortLabel(s.label).length), 0) * 7 + 12
    : 0;
  const chartW = Math.max(0, width - yLabelW - endLabelW);
  const drawH = height - TOP_PAD;
  const svgH = height + X_LABEL_H;

  const rangeMs =
    timestamps.length >= 2
      ? parseServerTime(timestamps[timestamps.length - 1]).getTime() -
        parseServerTime(timestamps[0]).getTime()
      : 0;

  const formatTime = (timestamp: string, range: number) =>
    formatTimestamp(timestamp, range, timeLocale, hourCycle);
  const pointCount = Math.max(
    timestamps.length,
    ...series.map((s) => s.data.length),
  );
  const positions = pointPositions(timestamps, pointCount);
  const gaps = gapStarts(positions);
  const xTickIndices = pickXTicks(
    timestamps,
    rangeMs,
    chartW,
    formatTime,
    positions,
  );
  const xAt = (index: number) => yLabelW + (positions[index] ?? 0) * chartW;
  const ends = showEndLabels
    ? series.flatMap((s) => {
        for (let i = s.data.length - 1; i >= 0; i--) {
          const v = s.data[i];
          if (v != null) return [{ s, x: xAt(i), y: valToY(v, drawH, domain) }];
        }
        return [];
      })
    : [];
  const endY = placeEndLabels(ends, endLabelW, TOP_PAD + drawH);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<SVGElement>) => {
      if (timestamps.length < 2 || chartW <= 0) return;
      const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
      const relX = e.clientX - rect.left - yLabelW;
      const index = nearestIndex(
        positions,
        Math.max(0, Math.min(1, relX / chartW)),
      );
      setTooltip({ x: e.clientX - rect.left, index });
    },
    [timestamps.length, chartW, yLabelW, positions],
  );

  return (
    <div
      ref={containerRef}
      className={cn("relative select-none w-full", className)}
    >
      {width > 0 && (
        <svg
          width={width}
          height={svgH}
          style={{ display: "block" }}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setTooltip(null)}
        >
          {/* Grid lines + Y labels */}
          {yTicks.map((tick, ti) => {
            const y = valToY(tick, drawH, domain);
            return (
              <g key={ti}>
                <line
                  x1={yLabelW}
                  y1={y}
                  x2={yLabelW + chartW}
                  y2={y}
                  stroke="var(--tmx-line)"
                  strokeWidth={1}
                />
                <text
                  x={yLabelW - 6}
                  y={y + 4}
                  fontSize="var(--tmx-font-small)"
                  textAnchor="end"
                  fill="var(--tmx-fg-dim)"
                >
                  {yFormatter(tick)}
                </text>
              </g>
            );
          })}

          {/* Left + bottom border */}
          <line
            x1={yLabelW}
            y1={TOP_PAD}
            x2={yLabelW}
            y2={TOP_PAD + drawH}
            stroke="var(--tmx-line)"
            strokeWidth={1}
          />
          <line
            x1={yLabelW}
            y1={TOP_PAD + drawH}
            x2={yLabelW + chartW}
            y2={TOP_PAD + drawH}
            stroke="var(--tmx-line)"
            strokeWidth={1}
          />

          {/* Series */}
          {chartW > 0 &&
            series.map((s) => {
              const d = buildLinePath(
                s.data,
                chartW,
                drawH,
                domain,
                positions,
                gaps,
              );
              if (!d) return null;
              return (
                <path
                  key={s.key}
                  d={d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray={s.dash}
                  transform={`translate(${yLabelW},0)`}
                />
              );
            })}

          {/* The name sits where its line ends, with a short tail at the right. */}
          {ends.map(({ s, x, y }, i) => {
            const atRight = x > yLabelW + chartW - 8;
            const textX = atRight ? yLabelW + chartW + 8 : x + 8;
            return (
              <g key={s.key}>
                {atRight && (
                  <line
                    x1={x}
                    y1={y}
                    x2={textX - 2}
                    y2={endY[i]}
                    stroke={s.color}
                    strokeWidth={1}
                  />
                )}
                <text
                  x={textX}
                  y={endY[i] + 4}
                  fontSize="var(--tmx-font-small)"
                  fill="var(--tmx-fg)"
                >
                  {shortLabel(s.label)}
                </text>
              </g>
            );
          })}

          {/* Crosshair */}
          {tooltip !== null && timestamps.length > 1 && chartW > 0 && (
            <line
              x1={xAt(tooltip.index)}
              y1={TOP_PAD}
              x2={xAt(tooltip.index)}
              y2={TOP_PAD + drawH}
              stroke="var(--tmx-fg-dim)"
              strokeWidth={1}
            />
          )}

          {/* X labels */}
          {xTickIndices.map((i, li) => {
            const isFirst = li === 0;
            const isLast = li === xTickIndices.length - 1;
            const x = xAt(i);
            return (
              <text
                key={i}
                x={x}
                y={svgH - 4}
                fontSize="var(--tmx-font-small)"
                textAnchor={isFirst ? "start" : isLast ? "end" : "middle"}
                fill="var(--tmx-fg-dim)"
              >
                {timestamps[i] ? formatTime(timestamps[i], rangeMs) : ""}
              </text>
            );
          })}
        </svg>
      )}

      {/* Tooltip */}
      {tooltip !== null && timestamps[tooltip.index] && (
        <div
          data-area="float"
          className="pointer-events-none absolute z-10 rounded-control bg-frame px-2 py-1 text-small text-fg line-box shadow-menu"
          style={{
            left: tooltip.x > width / 2 ? tooltip.x - 8 : tooltip.x + 8,
            top: 28,
            transform: tooltip.x > width / 2 ? "translateX(-100%)" : undefined,
          }}
        >
          <div className="text-fg-dim">
            {formatTime(timestamps[tooltip.index], rangeMs)}
          </div>
          {series.map((s) => {
            const v = s.data[tooltip.index];
            return (
              <div key={s.key} className="flex items-center gap-1">
                <span
                  className="inline-block size-2 shrink-0 rounded-pill"
                  style={{ background: s.color }}
                />
                <span className="text-fg-dim">{s.label}</span>
                <span className="font-strong">
                  {v != null ? yFormatter(v) : "--"}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
