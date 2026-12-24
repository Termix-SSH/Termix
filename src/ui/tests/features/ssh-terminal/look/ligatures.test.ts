import { describe, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import {
  ligatureRanges,
  setLigatures,
} from "../../../../features/ssh-terminal/look/ligatures";

describe("ligatureRanges", () => {
  it("joins the longest match at each place", () => {
    expect(ligatureRanges("a !== b => c")).toEqual([
      [2, 5],
      [8, 10],
    ]);
    expect(ligatureRanges("<!--->")[0]).toEqual([0, 5]);
  });

  it("leaves plain text alone", () => {
    expect(ligatureRanges("ls -la /tmp")).toEqual([]);
  });
});

describe("setLigatures", () => {
  const fake = () => {
    const element = document.createElement("div");
    const term = {
      element,
      rows: 24,
      refresh: vi.fn(),
      registerCharacterJoiner: vi.fn(() => 3),
      deregisterCharacterJoiner: vi.fn(),
    };
    return { term, element, as: term as unknown as Terminal };
  };

  it("registers one joiner and takes it back", () => {
    const { term, element, as } = fake();
    setLigatures(as, false);
    expect(term.registerCharacterJoiner).not.toHaveBeenCalled();
    setLigatures(as, true);
    setLigatures(as, true);
    expect(term.registerCharacterJoiner).toHaveBeenCalledTimes(1);
    expect(element.classList.contains("termix-ligatures")).toBe(true);
    setLigatures(as, false);
    expect(term.deregisterCharacterJoiner).toHaveBeenCalledWith(3);
    expect(term.refresh).toHaveBeenCalledWith(0, 23);
    expect(element.classList.contains("termix-ligatures")).toBe(false);
  });

  it("waits for the terminal to be on the page", () => {
    const term = { element: undefined, registerCharacterJoiner: vi.fn() };
    setLigatures(term as unknown as Terminal, true);
    expect(term.registerCharacterJoiner).not.toHaveBeenCalled();
  });
});
