import { cn } from "@/lib/utils";
import type { ConnectionRow } from "./connection-rows";

/** A value with its warning in words ahead of it, all of it on hover. */
export function ConnectionValue({ row }: { row: ConnectionRow }) {
  return (
    <span title={[row.value, row.warning].filter(Boolean).join(" | ")}>
      {row.warning && <span className="text-warn">{row.warning} | </span>}
      <span
        className={cn(
          (row.mono || row.wrap) && "whitespace-normal",
          row.mono ? "break-all font-mono" : row.wrap && "wrap-anywhere",
        )}
      >
        {row.value}
      </span>
    </span>
  );
}
