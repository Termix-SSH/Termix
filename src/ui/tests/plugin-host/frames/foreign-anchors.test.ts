import { describe, expect, it, vi } from "vitest";
import {
  foreignAnchorOf,
  setForeignAnchor,
  subscribeForeignAnchors,
} from "@/plugin-host/frames/foreign-anchors";

const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("foreign anchors", () => {
  it("tells listeners once when a view drops and sets its anchor in one commit", async () => {
    const iframe = document.createElement("iframe");
    const first = document.createElement("div");
    const second = document.createElement("div");
    setForeignAnchor(iframe, first);
    await tick();

    const listener = vi.fn(() => foreignAnchorOf(iframe));
    const stop = subscribeForeignAnchors(listener);
    setForeignAnchor(iframe, null);
    setForeignAnchor(iframe, second);
    expect(listener).not.toHaveBeenCalled();
    await tick();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.results[0].value).toBe(second);

    setForeignAnchor(iframe, second);
    await tick();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    setForeignAnchor(iframe, null);
  });
});
