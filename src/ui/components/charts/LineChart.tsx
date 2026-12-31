import { useRef, useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { parseServerTime } from "@/lib/server-time";
import { trendText } from "./chart-text";
import { formatTimestamp, pickXTicks } from "./x-ticks";
import {
  buildLinePath,
  gapStarts,
  placeEndLabels,
  pointPositions,
} from "@/components/charts/line-geometry";
import { TOP_PAD, valToY } from "@/components/charts/line-geometry";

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
  height?: number;
  className?: string;
  /** Writes each series' label where its line ends, if there is room. */
  endLabels?: boolean;
}

const Y_LABEL_MIN = 44;
const X_LABEL_H = 20;
const TICK_COUNT = 5;
const END_LABEL_CHARS = 14;
// Narrower than this and the names would take over the plot; the legend stays.
const END_LABELS_MIN_WIDTH = 480;

const shortLabel = (label: string) =>
  label.length > END_LABEL_CHARS
    ? `${label.slice(0, END_LABEL_CHARS - 1)}\u2026`
    : label;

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
  height = 160,
  className,
  endLabels = false,
}: LineChartProps) {
  const { t } = useTranslation();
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
    formatTimestamp(timestamp, range);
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

  const valueAt = (s: LineChartSeries, index: number) => {
    const v = s.data[index];
    return v != null ? yFormatter(v) : "--";
  };
  // The chart in words: the point the keys are on, else each line's trend.
  const words = (
    tooltip && timestamps[tooltip.index]
      ? [
          formatTime(timestamps[tooltip.index], rangeMs),
          ...series.map((s) => `${s.label} ${valueAt(s, tooltip.index)}`),
        ]
      : series.map((s) => `${s.label}: ${trendText(t, s.data, yFormatter)}`)
  ).join(", ");
  const lastIndex = Math.max(0, timestamps.length - 1);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && tooltip) {
      e.stopPropagation();
      setTooltip(null);
      return;
    }
    if (timestamps.length < 2 || chartW <= 0) return;
    const at = tooltip?.index ?? timestamps.length;
    const page = Math.max(1, Math.round(timestamps.length / 10));
    const next = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      PageDown: at - page,
      PageUp: at + page,
      Home: 0,
      End: lastIndex,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const index = Math.min(lastIndex, Math.max(0, next));
    setTooltip({ x: xAt(index), index });
  };

  return (
    <div
      ref={containerRef}
      // Arrow keys walk the points and each one is read out.
      role="slider"
      tabIndex={0}
      aria-label={t("common.chartOf", {
        names: series.map((s) => s.label).join(", "),
      })}
      aria-valuemin={0}
      aria-valuemax={lastIndex}
      aria-valuenow={Math.min(tooltip?.index ?? lastIndex, lastIndex)}
      aria-valuetext={words}
      aria-readonly
      onKeyDown={handleKeyDown}
      onBlur={() => setTooltip(null)}
      // Time runs left to right in every language.
      dir="ltr"
      className={cn("relative w-full select-none rounded-control", className)}
    >
      {width > 0 && (
        <svg
          data-slot="chart"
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
            return (
              <div key={s.key} className="flex items-center gap-1">
                <span
                  className="inline-block size-2 shrink-0 rounded-pill"
                  style={{ background: s.color }}
                />
                <span className="text-fg-dim">{s.label}</span>
                <span className="font-strong">{valueAt(s, tooltip.index)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
