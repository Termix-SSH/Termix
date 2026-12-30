import { useState, type ComponentProps } from "react";
import { Input } from "@/components/input";

/**
 * A number field that keeps what is being typed and saves it within range.
 * Clamping the field itself would turn a typed "30" into "100".
 */
export function BoundedNumberInput({
  value,
  min,
  max,
  onChange,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "min" | "max"> & {
  value: number | undefined;
  min: number;
  max: number;
  /** Undefined when the field was emptied. */
  onChange: (value: number | undefined) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      {...props}
      type="number"
      min={min}
      max={max}
      value={draft ?? value ?? ""}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        onChange(
          text
            ? Math.min(max, Math.max(min, Math.round(Number(text))))
            : undefined,
        );
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
