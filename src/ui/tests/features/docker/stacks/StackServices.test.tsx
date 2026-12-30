import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { StackServices } from "@/features/docker/stacks/StackServices";
import { CanChangeContext } from "@/features/docker/can-change";
import type { StackService } from "@/features/docker/types";

afterEach(cleanup);

const service = (name: string, state: string) =>
  ({ service: name, state, image: `${name}:1`, ports: "" }) as StackService;

function open(busy: string | null = null) {
  const on = { onRun: vi.fn(), onLogs: vi.fn(), onConsole: vi.fn() };
  render(
    <StackServices
      names={["db", "new", "web"]}
      services={[service("web", "running"), service("db", "exited")]}
      busy={busy}
      {...on}
    />,
  );
  return on;
}
const buttons = (label: string) =>
  screen.getAllByRole("button", { name: label }) as HTMLButtonElement[];

describe("StackServices", () => {
  it("starts, stops and restarts one service", () => {
    const { onRun } = open();
    expect(screen.getByText("docker.stacks.notCreated")).toBeTruthy();
    fireEvent.click(buttons("docker.start")[0]);
    fireEvent.click(buttons("docker.start")[1]);
    fireEvent.click(buttons("docker.stop")[0]);
    fireEvent.click(buttons("docker.restart")[2]);
    // One that was never made is deployed, not started.
    expect(onRun.mock.calls).toEqual([
      ["start", "db"],
      ["deploy", "new"],
      ["stop", "web"],
      ["restart", "web"],
    ]);
    expect(buttons("docker.restart")[1].disabled).toBe(true);
  });

  it("opens logs, and a shell only in a running service", () => {
    const { onLogs, onConsole } = open();
    fireEvent.click(buttons("docker.logs")[1]);
    expect(onLogs).toHaveBeenCalledWith("new");
    expect(
      buttons("docker.consoleTab").map((button) => button.disabled),
    ).toEqual([true, true, false]);
    fireEvent.click(buttons("docker.consoleTab")[2]);
    expect(onConsole).toHaveBeenCalledWith("web");
  });

  it("offers only logs and a shell to someone who may not change", () => {
    render(
      <CanChangeContext.Provider value={false}>
        <StackServices
          names={["web"]}
          services={[service("web", "running")]}
          busy={null}
          onRun={vi.fn()}
          onLogs={vi.fn()}
          onConsole={vi.fn()}
        />
      </CanChangeContext.Provider>,
    );
    for (const label of ["docker.start", "docker.stop", "docker.restart"]) {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
    }
    expect(buttons("docker.logs")).toHaveLength(1);
    expect(buttons("docker.consoleTab")).toHaveLength(1);
  });

  it("holds the buttons while something runs", () => {
    open("deploy");
    expect(buttons("docker.stop")[0].disabled).toBe(true);
    expect(buttons("docker.logs")[0].disabled).toBe(false);
  });
});
