import { describe, expect, it } from "vitest";
import { screenshotName } from "@/features/remote-desktop/screenshot";

describe("screenshot names", () => {
  const now = new Date(2026, 11, 23, 7, 5, 9);
  it("has the host and the local time", () => {
    expect(screenshotName("Win box", now)).toBe(
      "Win-box-2026-12-23-07-05-09.png",
    );
  });
  it("keeps a host name from making a path", () => {
    expect(screenshotName("../a/b", now)).toBe("a-b-2026-12-23-07-05-09.png");
    expect(screenshotName("", now)).toBe("session-2026-12-23-07-05-09.png");
  });
});
