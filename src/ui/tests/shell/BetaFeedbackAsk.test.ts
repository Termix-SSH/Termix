import { describe, expect, it } from "vitest";
import { betaAsk } from "@/shell/BetaFeedbackAsk";

const DAY = 24 * 60 * 60 * 1000;

describe("betaAsk", () => {
  it("never asks in a stable or dev build", () => {
    expect(betaAsk("27.1.0", null, 0)).toEqual({ state: null, ask: false });
    expect(betaAsk(undefined, null, 0)).toEqual({ state: null, ask: false });
  });

  it("asks once, two days after the first beta of a version was opened", () => {
    const first = betaAsk("27.1.0-beta.1", null, 1000);
    expect(first.ask).toBe(false);
    expect(first.state).toEqual({
      base: "27.1.0",
      firstSeen: 1000,
      asked: false,
    });

    expect(betaAsk("27.1.0-beta.1", first.state, 1000 + DAY).ask).toBe(false);

    const later = betaAsk("27.1.0-beta.2", first.state, 1000 + 2 * DAY);
    expect(later.ask).toBe(true);
    expect(later.state?.asked).toBe(true);

    expect(betaAsk("27.1.0-beta.3", later.state, 1000 + 9 * DAY).ask).toBe(
      false,
    );
  });

  it("starts over for the betas of the next version", () => {
    const old = { base: "27.1.0", firstSeen: 0, asked: true };
    const next = betaAsk("27.2.0-beta.1", old, 50 * DAY);
    expect(next).toEqual({
      state: { base: "27.2.0", firstSeen: 50 * DAY, asked: false },
      ask: false,
    });
  });
});
