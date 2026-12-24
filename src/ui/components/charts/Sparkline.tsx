import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { trendText } from "./chart-text";
import { sparklineGeometry, SPARKLINE_VIEW_W } from "./geometry";

interface SparklineProps {
  /** Series of values, oldest first. */
  data: Array<number | null | undefined>;
  /**
   * Fixed value domain [min, max]. When omitted the domain is derived from the
   * data. Providing a stable domain (e.g. [0, 100] for percentages) avoids the
   * jittery rescaling the old sparkline had.
   */
  domain?: [number, number];
  className?: string;
  /** Tailwind text-color class for the line/fill (uses currentColor). */
  colorClassName?: string;
  /** Show a dot on the last point. */
  showLastDot?: boolean;
  /** Internal coordinate height; the SVG scales to its container. */
  height?: number;
  /** No box of its own, for a chart that sits straight in a card. */
  bare?: boolean;
  /** Writes a value for screen readers. Percent when the domain is 0 to 100. */
  format?: (value: number) => string;
}

/**
 * Compact area + line chart. Uses a non-scaling stroke + a stable value domain
 * so the line stays crisp and readable regardless of container size.
 */
export function Sparkline({
  data,
  domain,
  className,
  colorClassName = "text-accent",
  showLastDot = true,
  height = 56,
  bare = false,
  format = (value) =>
    domain?.[1] === 100
      ? `${Math.round(value)}%`
      : String(Math.round(value * 100) / 100),
}: SparklineProps) {
  const { t } = useTranslation();
  const { hasData, coords, linePath, areaPath } = sparklineGeometry(
    data,
    height,
    domain,
  );
  const last = coords[coords.length - 1];

  return (
    <div
      dir="ltr"
      className={cn(
        "relative w-full overflow-hidden",
        !bare && "rounded-control line-box bg-content",
        colorClassName,
        className,
      )}
      style={{ height }}
    >
      {hasData && (
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox={`0 0 ${SPARKLINE_VIEW_W} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={trendText(t, data, format)}
        >
          <path d={areaPath} className="fill-hover" />
          <path
            d={linePath}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          {showLastDot && last && (
            <circle
              cx={last[0]}
              cy={last[1]}
              r={2.5}
              fill="currentColor"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      )}
    </div>
  );
}
