import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { shell } = vi.hoisted(() => ({
  shell: {
    tabs: { connectHost: vi.fn() },
    hosts: { edit: vi.fn(), tree: null, loading: true },
    callbacks: { openTab: () => {} },
  },
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../../shell/mock-shell")).mockShellContext(() => shell),
}));
vi.mock("@/sidebar/HostsPanel", () => ({
  HostsPanel: (props: {
    loading: boolean;
    onOpenTab: (host: object, type: string, options?: object) => void;
    onEditHost: (host: object) => void;
  }) => (
    <>
      <button onClick={() => props.onOpenTab({ id: 1 }, "terminal", { a: 1 })}>
        open
      </button>
      <button onClick={() => props.onEditHost({ id: 1 })}>edit</button>
      {props.loading && <span>loading</span>}
    </>
  ),
}));
vi.mock("@/dashboard/DashboardView", () => ({
  DashboardView: (props: { isVisible: boolean; shell: unknown }) => (
    <span>
      {props.isVisible && props.shell === shell.callbacks ? "dashboard" : "bad"}
    </span>
  ),
}));

import {
  DashboardComponent,
  HostTreeComponent,
} from "@/features/classic-layout/components";

afterEach(cleanup);

describe("the parts other plugins can place", () => {
  it("wires the host list to the shell", () => {
    render(<HostTreeComponent />);
    expect(screen.getByText("loading")).toBeTruthy();
    fireEvent.click(screen.getByText("open"));
    expect(shell.tabs.connectHost).toHaveBeenCalledWith({ id: 1 }, "terminal", {
      a: 1,
    });
    fireEvent.click(screen.getByText("edit"));
    expect(shell.hosts.edit).toHaveBeenCalledWith({ id: 1 });
  });

  it("wires the dashboard to the shell", () => {
    render(<DashboardComponent />);
    expect(screen.getByText("dashboard")).toBeTruthy();
  });
});
