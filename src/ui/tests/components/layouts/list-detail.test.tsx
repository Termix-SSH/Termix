import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ mobile: true }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.mobile }));

import { ListDetailLayout } from "@/components/layouts/layouts";

afterEach(async () => {
  cleanup();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

function renderLayout(onBack = vi.fn()) {
  render(
    <ListDetailLayout
      list={<p>the list</p>}
      detail={<input aria-label="Rule name" />}
      showDetail
      onBack={onBack}
    />,
  );
  return onBack;
}

describe("ListDetailLayout on a phone", () => {
  it("shows the item as a sub page with Back", () => {
    const onBack = renderLayout();
    expect(screen.queryByText("the list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("goes back on Escape and on the browser back button", () => {
    const onBack = renderLayout();
    fireEvent.keyDown(screen.getByLabelText("Rule name"), { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { termixSubPage: 0 } }),
      );
    });
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it("shows list and item side by side on a wide screen, with no Back", () => {
    m.mobile = false;
    renderLayout();
    expect(screen.getByText("the list")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /back/i })).toBeNull();
    m.mobile = true;
  });

  it("keeps what was typed when the phone turns to a wide screen and back", () => {
    const layout = () => (
      <ListDetailLayout
        list={<p>the list</p>}
        detail={<input aria-label="Rule name" />}
        showDetail
        onBack={() => {}}
      />
    );
    const view = render(layout());
    const input = screen.getByLabelText("Rule name");
    fireEvent.change(input, { target: { value: "half" } });
    for (const mobile of [false, true]) {
      m.mobile = mobile;
      view.rerender(layout());
      expect(screen.getByLabelText("Rule name")).toBe(input);
    }
    expect((input as HTMLInputElement).value).toBe("half");
  });
});
