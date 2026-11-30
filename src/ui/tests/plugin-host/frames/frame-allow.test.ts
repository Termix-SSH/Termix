import { describe, expect, it } from "vitest";
import { frameAllowFor } from "@/plugin-host/frames/frame-allow";

describe("frameAllowFor", () => {
  it("delegates clipboard-write and focus-without-user-activation on Chromium browsers", () => {
    const allow = frameAllowFor(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
    );
    expect(allow).toContain("clipboard-write");
    expect(allow).toContain("focus-without-user-activation *");
  });

  it("omits the allow attribute on Firefox to avoid unknown-feature warnings", () => {
    expect(
      frameAllowFor(
        "Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0",
      ),
    ).toBeUndefined();
  });
});
