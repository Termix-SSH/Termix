import { describe, expect, it } from "vitest";
import {
  HOST_PAGE_CARDS,
  HOST_PAGE_CARD_LABELS,
} from "@/features/host-metrics/host-page-cards";
import { CARD_DEFINITIONS } from "@/features/host-metrics/cards";

describe("host page card labels", () => {
  it("match the card definitions they stand in for", () => {
    for (const id of HOST_PAGE_CARDS) {
      expect(HOST_PAGE_CARD_LABELS[id]).toBe(CARD_DEFINITIONS[id]?.labelKey);
    }
    expect(Object.keys(HOST_PAGE_CARD_LABELS).sort()).toEqual(
      [...HOST_PAGE_CARDS].sort(),
    );
  });
});
