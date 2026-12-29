export type AskState = { base: string; firstSeen: number; asked: boolean };

/**
 * Beta builds ask for feedback once per coming version, two days after the
 * first beta of it was opened here. Returns the state to save and whether to
 * ask now.
 */
export function betaAsk(
  version: string | undefined,
  saved: AskState | null,
  now: number,
): { state: AskState | null; ask: boolean } {
  const match = /^(\d+\.\d+\.\d+)-beta\.\d+$/.exec(version ?? "");
  if (!match) return { state: null, ask: false };
  const base = match[1];
  if (!saved || saved.base !== base || !Number.isFinite(saved.firstSeen)) {
    return { state: { base, firstSeen: now, asked: false }, ask: false };
  }
  if (saved.asked || now - saved.firstSeen < WAIT) {
    return { state: saved, ask: false };
  }
  return { state: { ...saved, asked: true }, ask: true };
}

const WAIT = 2 * 24 * 60 * 60 * 1000;
