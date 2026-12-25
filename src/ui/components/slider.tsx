import * as React from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";

import { RowLabelContext } from "@/components/row-label";
import { cn } from "@/lib/utils";

/**
 * The name goes on each thumb, which is what a screen reader focuses.
 * `valueText` shows the value at the right end of the bar, on the same row.
 * `marks` points out places on the bar, each from 0 to 1.
 */
function Slider({
  className,
  defaultValue,
  value,
  min = 0,
  max = 100,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  valueText,
  marks = [],
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & {
  valueText?: React.ReactNode;
  marks?: readonly number[];
}) {
  const _values = React.useMemo(
    () =>
      Array.isArray(value)
        ? value
        : Array.isArray(defaultValue)
          ? defaultValue
          : [min, max],
    [value, defaultValue, min, max],
  );

  const rowLabel = React.useContext(RowLabelContext);
  const withValue = valueText !== undefined;
  const slider = (
    <SliderPrimitive.Root
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      className={cn(
        "relative flex w-full touch-none items-center select-none data-[disabled]:opacity-50 data-[orientation=horizontal]:h-control data-[orientation=vertical]:h-full data-[orientation=vertical]:min-h-form-label data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col",
        withValue && "min-w-0 flex-1",
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        className={cn(
          "relative grow overflow-hidden rounded-control bg-hover data-[orientation=horizontal]:h-1 data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-1",
        )}
      >
        <SliderPrimitive.Range
          data-slot="slider-range"
          className={cn(
            "absolute bg-accent data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full",
          )}
        />
      </SliderPrimitive.Track>
      {marks.map((mark) => (
        <span
          key={mark}
          aria-hidden
          data-slot="slider-mark"
          className="pointer-events-none absolute inset-y-2 w-1 bg-warn"
          style={{ insetInlineStart: `${mark * 100}%` }}
        />
      ))}
      {Array.from({ length: _values.length }, (_, index) => (
        <SliderPrimitive.Thumb
          data-slot="slider-thumb"
          key={index}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy ?? (ariaLabel ? undefined : rowLabel)}
          aria-describedby={ariaDescribedBy}
          aria-valuetext={typeof valueText === "string" ? valueText : undefined}
          className="block size-icon shrink-0 rounded-control line-box bg-accent hover:border-focus focus-visible:border-focus focus-visible:outline-hidden disabled:pointer-events-none"
        />
      ))}
    </SliderPrimitive.Root>
  );
  if (!withValue) return slider;
  return (
    <div
      data-slot="slider-field"
      className="flex w-full min-w-0 items-center gap-3"
    >
      {slider}
      <output
        aria-hidden
        className="min-w-short-field shrink-0 whitespace-nowrap text-end text-small tabular-nums text-fg-dim"
      >
        {valueText}
      </output>
    </div>
  );
}

export { Slider };
