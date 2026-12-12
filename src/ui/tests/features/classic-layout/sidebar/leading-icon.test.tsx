import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

afterEach(() => {
  cleanup();
  vi.resetModules();
  vi.doUnmock("@/plugin-host/sdk-ui");
});

describe("LeadingIcon (Termix-SSH/Termix#2047)", () => {
  it("draws core's host icon when core has one", async () => {
    vi.doMock("@/plugin-host/sdk-ui", () => ({
      HostLeadingIcon: ({ size }: { size?: string }) => (
        <span data-testid="core-icon">{size ?? "compact"}</span>
      ),
    }));
    const { LeadingIcon } =
      await import("@/features/classic-layout/sidebar/leading-icon");
    const view = render(<LeadingIcon host={{ id: 1 }} size="large" />);
    expect(view.getByTestId("core-icon").textContent).toBe("large");
  });

  it("draws nothing on an older core", async () => {
    vi.doMock("@/plugin-host/sdk-ui", () => ({}));
    const { LeadingIcon } =
      await import("@/features/classic-layout/sidebar/leading-icon");
    const view = render(<LeadingIcon host={{ id: 1 }} />);
    expect(view.container.innerHTML).toBe("");
  });
});
