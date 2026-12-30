import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  ShellControllerContext,
  useShell,
} from "@/shell/controller/shell-context";
import { createShellStore } from "@/shell/controller/shell-store";
import type { ShellController } from "@/shell/controller/types";

afterEach(cleanup);

const shellWith = (activeId: string, list: string[]) =>
  ({ tabs: { activeId, list } }) as unknown as ShellController;

describe("useShell", () => {
  it("redraws only when what it selects changes", () => {
    const list = ["a", "b"];
    const store = createShellStore(shellWith("a", list));
    let draws = 0;
    function Count() {
      const { tabs } = useShell((shell) => ({ tabs: shell.tabs.list }));
      draws += 1;
      return <span>{tabs.join()}</span>;
    }
    render(
      <ShellControllerContext.Provider value={store}>
        <Count />
      </ShellControllerContext.Provider>,
    );
    act(() => store.set(shellWith("b", list)));
    expect(draws).toBe(1);
    act(() => store.set(shellWith("b", ["a"])));
    expect(draws).toBe(2);
    expect(screen.getByText("a")).toBeTruthy();
  });
});
