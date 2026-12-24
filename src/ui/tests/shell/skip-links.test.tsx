import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CONTENT_ID, SkipLinks } from "@/shell/frame/SkipLinks";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe("skip links", () => {
  it("is the first focus stop and moves focus without changing the address", async () => {
    render(
      <>
        <SkipLinks sidebar />
        <button>other</button>
        <div id={CONTENT_ID} tabIndex={-1} />
      </>,
    );
    const address = window.location.href;
    await userEvent.tab();
    const link = screen.getByText("frame.skipToContent");
    expect(document.activeElement).toBe(link);
    await userEvent.click(link);
    expect(document.activeElement?.id).toBe(CONTENT_ID);
    expect(window.location.href).toBe(address);
    expect(screen.getByText("frame.skipToSidebar")).toBeTruthy();
  });

  it("offers no sidebar link without a sidebar", () => {
    render(<SkipLinks sidebar={false} />);
    expect(screen.queryByText("frame.skipToSidebar")).toBeNull();
  });
});
