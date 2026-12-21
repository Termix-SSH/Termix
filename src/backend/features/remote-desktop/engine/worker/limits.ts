/** The largest screen a remote server may make the engine hold. */
export const SCREEN_LIMITS = { side: 16384, area: 8192 * 8192 } as const;

export function screenTooLarge(width: number, height: number): boolean {
  return (
    width > SCREEN_LIMITS.side ||
    height > SCREEN_LIMITS.side ||
    width * height > SCREEN_LIMITS.area
  );
}
