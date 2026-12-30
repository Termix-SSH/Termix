import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import {
  HostRowFrameContext,
  useHostRowFrame,
  type HostRowFrame,
} from "@/shell/frame/host-row-frame";
import { createShellStore } from "@/shell/controller/shell-store";

afterEach(cleanup);

const frame = (frontHostId: string): HostRowFrame => ({
  openCount: () => 1,
  activate: () => true,
  close: () => {},
  showClose: false,
  openInTree: true,
  osLogos: true,
  pluginBadges: true,
  menuButton: false,
  frontHostId,
});

describe("useHostRowFrame", () => {
  it("redraws only the rows that change when the front host moves", () => {
    const store = createShellStore(frame("1"));
    const draws: Record<string, number> = {};
    function Row({ id }: { id: string }) {
      useHostRowFrame(id);
      draws[id] = (draws[id] ?? 0) + 1;
      return null;
    }
    const rows = ["1", "2", "3"].map((id) => <Row key={id} id={id} />);
    render(
      <HostRowFrameContext.Provider value={store}>
        {rows}
      </HostRowFrameContext.Provider>,
    );
    act(() => store.set(frame("2")));
    expect(draws).toEqual({ "1": 2, "2": 2, "3": 1 });
  });
});
