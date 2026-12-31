export function JobProgress({
  percent,
  label,
}: {
  percent: number | null;
  label: string;
}) {
  return (
    <progress
      aria-label={label}
      className="h-1 w-full accent-brand"
      max={100}
      value={percent ?? undefined}
    />
  );
}
