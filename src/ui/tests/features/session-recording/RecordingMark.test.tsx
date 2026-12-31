import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ on: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => phone.on }));

import { RecordingMark } from "@/features/session-recording/RecordingMark";
import { setToolStatusOutlet } from "@/shell/frame/tool-status-outlet";

const on = { active: true, required: false };
const MARK = "features.session-recording.live.on";

afterEach(() => {
  cleanup();
  phone.on = false;
  setToolStatusOutlet("t1", null);
});

describe("the recording mark", () => {
  it("is over the session until its tab has a bottom bar", () => {
    const { container } = render(<RecordingMark recording={on} tabId="t1" />);
    expect(container.contains(screen.getByRole("status"))).toBe(true);
    const bar = document.createElement("span");
    document.body.append(bar);
    act(() => setToolStatusOutlet("t1", bar));
    expect(bar.contains(screen.getByRole("status"))).toBe(true);
    expect(container.textContent).toBe("");
    bar.remove();
  });

  it("stays over a session in full screen, which hides the bar", () => {
    const bar = document.createElement("span");
    setToolStatusOutlet("t1", bar);
    const { container } = render(
      <RecordingMark recording={on} tabId="t1" barHidden />,
    );
    expect(container.contains(screen.getByRole("status"))).toBe(true);
    expect(bar.textContent).toBe("");
  });

  it("is only a dot on a phone, that screen readers still read", () => {
    phone.on = true;
    const { container } = render(<RecordingMark recording={on} />);
    expect(container.querySelector(".sr-only")?.textContent).toBeTruthy();
  });

  it("says when a recording stopped on its own, and nothing otherwise", () => {
    const { container, rerender } = render(<RecordingMark recording={on} />);
    expect(container.textContent).toMatch(new RegExp(`${MARK}|Recording`));
    rerender(
      <RecordingMark
        recording={{ active: false, required: false, cutShort: "diskFull" }}
      />,
    );
    expect(container.textContent).toMatch(/stopped/);
    rerender(<RecordingMark recording={{ active: false, required: false }} />);
    expect(container.textContent).toBe("");
    rerender(<RecordingMark recording={null} />);
    expect(container.textContent).toBe("");
  });
});
