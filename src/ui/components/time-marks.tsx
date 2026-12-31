import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Marks closer than this, in pixels, become one, so each can still be hit. */
const APART = 24;

/** Neighbors that would overlap, as lists of indexes. `places` is in order. */
function groups(places: readonly number[], width: number): number[][] {
  const found: number[][] = [];
  places.forEach((place, index) => {
    const last = found.at(-1);
    if (last && width && (place - places[last[0]]) * width < APART) {
      last.push(index);
    } else {
      found.push([index]);
    }
  });
  return found;
}

/**
 * Places on a time bar that can be clicked, on a row of their own over it.
 * The keyboard reaches the same places another way, so no Tab stops.
 */
export function TimeMarks({
  places,
  label,
  onSelect,
}: {
  /** Each from 0 to 1, in order. */
  places: readonly number[];
  label: (indexes: number[]) => string;
  onSelect: (indexes: number[]) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const measure = () => setWidth(row.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} data-slot="time-marks" className="relative h-6">
      {groups(places, width).map((group) => (
        <button
          key={group[0]}
          type="button"
          tabIndex={-1}
          aria-label={label(group)}
          title={label(group)}
          className="absolute top-0 flex size-6 -translate-x-1/2 items-center justify-center rounded-control hover:bg-hover"
          style={{ insetInlineStart: `${places[group[0]] * 100}%` }}
          onClick={() => onSelect(group)}
        >
          <span
            className={cn(
              "rounded-pill bg-accent",
              group.length > 1
                ? "px-1 text-small tabular-nums text-accent-fg"
                : "size-2",
            )}
          >
            {group.length > 1 ? group.length : null}
          </span>
        </button>
      ))}
    </div>
  );
}
