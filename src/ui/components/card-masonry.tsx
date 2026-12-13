/** Column counts per container width tier, for each column preference. */
const COLUMN_STEPS: Record<number, [number, number, number, number]> = {
  1: [1, 1, 1, 1],
  2: [1, 2, 2, 2],
  3: [1, 2, 3, 3],
  4: [1, 2, 3, 4],
};

const TIERS = { md: 640, lg: 960, xl: 1240 };

/** How many columns fit a container of this width for a column preference. */
export function masonryColumns(width: number, columns: number): number {
  const steps = COLUMN_STEPS[columns] ?? COLUMN_STEPS[3];
  if (width >= TIERS.xl) return steps[3];
  if (width >= TIERS.lg) return steps[2];
  if (width >= TIERS.md) return steps[1];
  return steps[0];
}
