// The shell side of the plugin frame conformance list: the sandbox, the
// permissions and focus. The frame side is in
// packages/plugin-kit/tests/plugin-frame/conformance.test.tsx.
import { afterEach, describe, expect, it } from "vitest";
import { frameAllowFor } from "@/plugin-host/frames/frame-allow";
import { SANDBOX } from "@/plugin-host/frames/PluginFrameView";
import { settleFrameFocus } from "@/plugin-host/frames/frame-focus";

afterEach(() => {
  document.body.innerHTML = "";
});

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/158.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko Firefox/140.0";

describe("plugin frame conformance, shell side", () => {
  it("sandbox: scripts only, nothing else", () => {
    expect(SANDBOX).toBe("allow-scripts");
  });

  it("permissions: clipboard write and local network, focus only for panes", () => {
    const allow = frameAllowFor(CHROME) ?? "";
    expect(allow).toContain("clipboard-write");
    expect(allow).toContain("local-network-access *");
    expect(allow).toContain("loopback-network *");
    expect(allow).not.toContain("focus-without-user-activation");
    expect(frameAllowFor(CHROME, { focus: true })).toContain(
      "focus-without-user-activation *",
    );
    expect(frameAllowFor(FIREFOX)).toBeUndefined();
  });

  it("focus: a hidden tab frame lets go and the shown one takes it", () => {
    const make = (shown: boolean) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("data-plugin-frame", "demo");
      frame.setAttribute("data-frame-tab", "");
      frame.checkVisibility = () => shown;
      document.body.appendChild(frame);
      return frame;
    };
    const hidden = make(false);
    const shown = make(true);
    hidden.focus();
    settleFrameFocus();
    expect(document.activeElement).toBe(shown);
  });
});
