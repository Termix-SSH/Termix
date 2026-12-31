import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readLocal,
  readLocalJson,
  saveLocal,
  saveLocalJson,
} from "@/lib/local-storage";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("local storage", () => {
  it("keeps text and JSON", () => {
    saveLocal("a", "1");
    saveLocalJson("b", { x: [1] });
    expect(readLocal("a")).toBe("1");
    expect(readLocalJson("b")).toEqual({ x: [1] });
    expect(readLocalJson("missing")).toBeNull();
  });

  it("reads damaged JSON as nothing", () => {
    localStorage.setItem("b", "{oops");
    expect(readLocalJson("b")).toBeNull();
  });

  it("does not throw when storage is blocked", () => {
    const blocked = () => {
      throw new Error("denied");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    expect(() => saveLocalJson("b", 1)).not.toThrow();
    expect(readLocal("b")).toBeNull();
    expect(readLocalJson("b")).toBeNull();
    vi.unstubAllGlobals();
  });
});
