import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubPage } from "@/components/sub-page";

function Harness({ onBack }: { onBack?: () => void }) {
  const [open, setOpen] = useState(true);
  if (!open) return <p>closed</p>;
  return (
    <SubPage
      title="Edit snippet"
      actions={<button type="button">Save</button>}
      onBack={() => {
        onBack?.();
        setOpen(false);
      }}
    >
      <input aria-label="Name" />
    </SubPage>
  );
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("SubPage", () => {
  afterEach(async () => {
    await flush();
  });

  it("shows Back, the title and the actions in one row", () => {
    render(<Harness />);
    const header = document.querySelector(
      "[data-slot='sub-page-header']",
    ) as HTMLElement;
    expect(header).toBeTruthy();
    expect(header.textContent).toContain("Edit snippet");
    expect(header.textContent).toContain("Save");
    expect(screen.getByRole("button", { name: /back/i })).toBeTruthy();
  });

  it("Back goes back", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getByText("closed")).toBeTruthy();
  });

  it("Escape goes back, also from a field inside", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("takes focus so Escape works right away", () => {
    render(<Harness />);
    const root = document.querySelector("[data-slot='sub-page']");
    expect(document.activeElement).toBe(root);
  });

  it("the browser back button goes back", async () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);
    expect(window.history.state?.termixSubPage).toBeGreaterThan(0);
    const below = { ...(window.history.state ?? {}), termixSubPage: 0 };
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: below }));
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getByText("closed")).toBeTruthy();
  });

  it("closing with Back takes its history entry back out", async () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    await flush();
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });

  it("leaves the entry of a tab switched to on top of it", async () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const { unmount } = render(<Harness />);
    // What the tab history does: a new entry that copies the state.
    window.history.pushState({ ...window.history.state, termixTab: 7 }, "");
    unmount();
    await flush();
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
  });
});
