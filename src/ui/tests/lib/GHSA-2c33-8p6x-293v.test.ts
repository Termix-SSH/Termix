/** GHSA-2c33-8p6x-293v. A program on a host never gets the clipboard. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { RobustClipboardProvider } from "@/lib/clipboard-provider";

afterEach(() => vi.unstubAllGlobals());

describe("GHSA-2c33-8p6x-293v", () => {
  it("answers a clipboard query with nothing and never reads it", async () => {
    const readText = vi.fn(async () => "a copied password");
    vi.stubGlobal("navigator", { clipboard: { readText } });
    vi.stubGlobal("electronClipboard", { readText });
    const provider = new RobustClipboardProvider();

    for (const selection of ["c", "p"] as const) {
      expect(await provider.readText(selection as never)).toBe("");
    }
    expect(readText).not.toHaveBeenCalled();
    provider.dispose();
  });
});
