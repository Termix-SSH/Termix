import { describe, expect, it } from "vitest";
import {
  HOST_PAGE_CARDS,
  HOST_PAGE_CARD_LABELS,
} from "@/features/host-metrics/host-page-cards";
import { CARD_DEFINITIONS } from "@/features/host-metrics/cards";
import en from "@/locales/en.json";

const text = (key: string) =>
  key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      (en as { features: Record<string, unknown> }).features["host-metrics"],
    );

describe("host page card labels", () => {
  it("name a real card with a short label in en.json", () => {
    for (const id of HOST_PAGE_CARDS) {
      expect(CARD_DEFINITIONS[id]).toBeDefined();
      expect(typeof text(HOST_PAGE_CARD_LABELS[id])).toBe("string");
    }
    expect(Object.keys(HOST_PAGE_CARD_LABELS).sort()).toEqual(
      [...HOST_PAGE_CARDS].sort(),
    );
  });
});
