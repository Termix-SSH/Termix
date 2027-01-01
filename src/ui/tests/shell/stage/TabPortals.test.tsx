import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";

vi.mock("@/api/auth-api", () => ({
  getUserInfo: vi.fn(async () => ({ is_admin: false })),
}));
vi.mock("@/api/open-tabs-api", () => ({
  getUserPreferences: vi.fn(async () => ({ reopenTabsOnLogin: false })),
  saveUserPreferences: vi.fn(async () => {}),
  getOpenTabs: vi.fn(async () => []),
  getActiveSessions: vi.fn(async () => []),
  addOpenTab: vi.fn(async () => {}),
  deleteOpenTab: vi.fn(async () => {}),
  patchOpenTab: vi.fn(async () => {}),
}));
vi.mock("@/api/ssh-host-management-api", () => ({
  getSSHHosts: vi.fn(async () => []),
  createSSHHost: vi.fn(async () => ({})),
}));
vi.mock("@/api/credentials-api", () => ({
  getSSHFolders: vi.fn(async () => []),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

import {
  type TabRenderProps,
  registerTabType,
  resetTabTypes,
} from "@/registry/tab-registry";
import { ShellControllerProvider } from "@/shell/controller/ShellControllerProvider";
import { useShellController } from "@/shell/controller/shell-context";
import type { ShellController } from "@/shell/controller/types";
import { TabPortals } from "@/shell/stage/TabPortals";
import { TabStage } from "@/shell/stage/TabStage";

const mounts = { count: 0 };

/** Stands in for a terminal: a session id and scrollback that a remount would lose. */
function FakeTerminal({ tab }: TabRenderProps) {
  const session = useRef(`session-${Math.random().toString(36).slice(2)}`);
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    mounts.count += 1;
  }, []);
  return (
    <div data-testid={`term-${tab.id}`} data-session={session.current}>
      <button type="button" onClick={() => setLines((l) => [...l, "line"])}>
        write {tab.id}
      </button>
      <pre>{lines.join("\n")}</pre>
    </div>
  );
}

let shell: ShellController | null = null;
function Capture() {
  shell = useShellController();
  return null;
}

// Two shells that put the stage in very different places.
function RailLayout() {
  return (
    <div data-testid="rail-layout" className="flex">
      <nav>rail</nav>
      <main>
        <TabStage />
      </main>
    </div>
  );
}
function TopBarLayout() {
  return (
    <div data-testid="topbar-layout">
      <header>bar</header>
      <section>
        <div>
          <TabStage />
        </div>
      </section>
    </div>
  );
}

let showLayout: ((id: "rail" | "topbar") => void) | null = null;
function SwitchingLayout() {
  const [id, setId] = useState<"rail" | "topbar">("rail");
  showLayout = setId;
  return id === "rail" ? <RailLayout /> : <TopBarLayout />;
}

function App() {
  return (
    <ShellControllerProvider username="ada" onLogout={() => {}}>
      <Capture />
      <SwitchingLayout />
      <TabPortals />
    </ShellControllerProvider>
  );
}

beforeEach(() => {
  mounts.count = 0;
  shell = null;
  registerTabType({
    id: "fake-terminal",
    component: FakeTerminal,
    hostless: true,
    multiInstance: true,
  });
});

afterEach(() => {
  cleanup();
  resetTabTypes();
});

describe("TabPortals", () => {
  it("keeps three sessions and their scrollback through a split and a move of the stage", async () => {
    render(<App />);
    await screen.findByTestId("rail-layout");
    await waitFor(() => expect(shell).not.toBeNull());

    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      act(() => {
        ids.push(shell!.tabs.openMultiInstance("fake-terminal"));
      });
    }
    const terms = await Promise.all(
      ids.map((id) => screen.findByTestId(`term-${id}`)),
    );
    const sessions = terms.map((el) => el.dataset.session);
    expect(mounts.count).toBe(3);

    // Some output in every terminal.
    for (const id of ids) act(() => screen.getByText(`write ${id}`).click());
    const scrollback = () =>
      terms.map((el) => el.querySelector("pre")!.textContent);
    expect(scrollback()).toEqual(["line", "line", "line"]);

    const check = () => {
      ids.forEach((id, index) => {
        const el = screen.getByTestId(`term-${id}`);
        expect(el).toBe(terms[index]);
        expect(el.dataset.session).toBe(sessions[index]);
      });
      expect(scrollback()).toEqual(["line", "line", "line"]);
      expect(mounts.count).toBe(3);
    };

    // The second one into a split, then back out.
    const moved = ids[1];
    act(() => {
      shell!.split.handleAction({ kind: "split", tabId: moved, edge: "right" });
    });
    await waitFor(() =>
      expect(terms[1].closest("[data-split-pane-id]")).not.toBeNull(),
    );
    check();
    const splitId = shell!.split.active!.id;
    act(() => {
      shell!.split.handleAction({ kind: "unsplit", splitTabId: splitId });
    });
    await waitFor(() =>
      expect(terms[1].closest("[data-split-pane-id]")).toBeNull(),
    );
    check();

    // Move the stage somewhere else and back.
    act(() => showLayout!("topbar"));
    const topbar = await screen.findByTestId("topbar-layout");
    await waitFor(() =>
      terms.forEach((el) => expect(topbar.contains(el)).toBe(true)),
    );
    expect(screen.queryByTestId("rail-layout")).toBeNull();
    check();

    act(() => showLayout!("rail"));
    const rail = await screen.findByTestId("rail-layout");
    await waitFor(() =>
      terms.forEach((el) => expect(rail.contains(el)).toBe(true)),
    );
    check();
  });

  it("draws a tab whose type is registered after it is already open", async () => {
    render(<App />);
    await waitFor(() => expect(shell).not.toBeNull());
    let id = "";
    act(() => {
      id = shell!.tabs.openMultiInstance("late-tool");
    });
    expect(screen.queryByTestId(`term-${id}`)).toBeNull();

    act(() => {
      registerTabType({
        id: "late-tool",
        component: FakeTerminal,
        hostless: true,
      });
    });
    expect(await screen.findByTestId(`term-${id}`)).not.toBeNull();
  });
});
