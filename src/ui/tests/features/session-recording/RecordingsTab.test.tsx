import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TabProps, TermixApp } from "@/app-api";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/features/session-recording/RecordingsList", () => ({
  RecordingsList: (props: { onOpen: (recording: unknown) => void }) => {
    list(props);
    return <button onClick={() => props.onOpen({ id: 5 })}>open five</button>;
  },
}));
vi.mock("@/features/session-recording/player/RecordingPlayer", () => ({
  RecordingPlayer: (props: {
    id: number;
    startAt: number;
    onBack: () => void;
  }) => (
    <button
      onClick={props.onBack}
    >{`playing ${props.id} at ${props.startAt}`}</button>
  ),
}));

import { activate } from "@/features/session-recording/index";
import { RecordingsTab } from "@/features/session-recording/RecordingsTab";

const tab = (data?: object) => (
  <RecordingsTab {...({ tab: { data }, isVisible: true } as TabProps)} />
);
const link = (params: Record<string, string>) => ({ viewLink: { params } });

beforeEach(() => list.mockClear());
afterEach(cleanup);

describe("the Recordings page", () => {
  it("opens a recording over the list, and goes back to it", async () => {
    render(tab());
    expect(list.mock.calls[0][0]).toMatchObject({ visible: true, host: null });
    fireEvent.click(screen.getByText("open five"));
    fireEvent.click(await screen.findByText("playing 5 at 0"));
    expect(screen.queryByText(/playing/)).toBeNull();
  });

  it("follows links, also while it is open", async () => {
    const { rerender } = render(tab(link({ recording: "7", t: "1m30s" })));
    expect(await screen.findByText("playing 7 at 90")).toBeTruthy();
    expect(list.mock.calls.at(-1)![0].visible).toBe(false);
    rerender(tab(link({ recording: "8" })));
    expect(await screen.findByText("playing 8 at 0")).toBeTruthy();
    rerender(tab({ host: { id: 3, name: "box" } }));
    expect(screen.queryByText(/playing/)).toBeNull();
    expect(list.mock.calls.at(-1)![0].host).toEqual({ id: 3, name: "box" });
  });

  it("ignores a link that names no recording", () => {
    render(tab(link({ recording: "x" })));
    expect(screen.queryByText(/playing/)).toBeNull();
  });
});

describe("where recordings can be opened from", () => {
  const start = async (hasPermission: () => Promise<boolean>) => {
    const app = {
      registerTab: vi.fn(),
      registerRailItem: vi.fn(),
      registerHostAction: vi.fn(),
      hasPermission,
    };
    activate(app as unknown as TermixApp);
    await Promise.resolve();
    await Promise.resolve();
    return {
      rail: app.registerRailItem.mock.calls[0][0],
      action: app.registerHostAction.mock.calls[0][0],
    };
  };

  it("is only shown to people who may see them", async () => {
    const { rail, action } = await start(async () => true);
    expect(rail.permission).toBe("view");
    expect(action.when()).toBe(true);
    expect((await start(async () => false)).action.when()).toBe(false);
    const failed = await start(() => Promise.reject(new Error("x")));
    expect(failed.action.when()).toBe(false);
  });

  it("opens the page on the host it was chosen for", async () => {
    const { action } = await start(async () => true);
    const openSingletonTab = vi.fn();
    action.run({ id: "9", name: "web" }, { openSingletonTab });
    expect(openSingletonTab).toHaveBeenCalledWith("session-logs", {
      data: { host: { id: 9, name: "web" } },
    });
  });
});
