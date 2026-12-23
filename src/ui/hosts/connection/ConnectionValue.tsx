import type { ConnectionRow } from "./connection-rows";

/** A value with its warning in words ahead of it, all of it on hover. */
export function ConnectionValue({ row }: { row: ConnectionRow }) {
  return (
    <span title={[row.value, row.warning].filter(Boolean).join(" | ")}>
      {row.warning && <span className="text-warn">{row.warning} | </span>}
      {/* Names and fingerprints are read in full, so they wrap. */}
      <span
        className={
          row.mono ? "whitespace-normal break-all font-mono" : undefined
        }
      >
        {row.value}
      </span>
    </span>
  );
}
