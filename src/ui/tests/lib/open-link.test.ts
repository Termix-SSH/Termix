import { afterEach, describe, expect, it } from "vitest";
import { captureOpenLink, takeOpenLink } from "@/lib/open-link";

const go = (path: string) => window.history.replaceState({}, "", path);

afterEach(() => {
  sessionStorage.clear();
  go("/");
});

describe("open links", () => {
  it("keeps the place and takes it off the address", () => {
    go("/termix/?open=alerts&alert=7&tab=2");
    captureOpenLink();
    expect(window.location.pathname + window.location.search).toBe(
      "/termix/?tab=2",
    );
    expect(takeOpenLink()).toEqual({ open: "alerts", alert: 7 });
    expect(takeOpenLink()).toBeNull();
  });

  it("knows the account link of the desktop app", () => {
    go("/?open=account");
    captureOpenLink();
    expect(takeOpenLink()).toEqual({ open: "account" });
  });

  it("drops places it does not know", () => {
    go("/?open=settings");
    captureOpenLink();
    expect(window.location.search).toBe("");
    expect(takeOpenLink()).toBeNull();
  });

  it("takes off the marker that skipped the offline page", () => {
    go("/?termix-direct=1&view=terminal");
    captureOpenLink();
    expect(window.location.search).toBe("?view=terminal");
    expect(takeOpenLink()).toBeNull();
  });
});
