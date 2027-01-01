import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key} ${JSON.stringify(opts)}` : key,
  }),
  useHosts: () => ({ hosts: m.hosts, loaded: true }),
  invokeAction: vi.fn(),
}));
const m = vi.hoisted(() => ({ hosts: [] as Record<string, unknown>[] }));

import { setCarefulHosts } from "@/lib/careful-hosts";
import { registerUpkeep } from "@/features/host-metrics/upkeep/register";
import { canMaintain } from "@/features/host-metrics/upkeep/upkeep-hosts";
import { UpdatesView } from "@/features/host-metrics/upkeep/UpdatesView";
import { RunView } from "@/features/host-metrics/upkeep/RunView";
import { PowerDialog } from "@/features/host-metrics/upkeep/PowerDialog";
import { useChecks } from "@/features/host-metrics/upkeep/use-checks";
import { UpkeepMenu } from "@/features/host-metrics/upkeep/UpkeepMenu";
import type { UpkeepApi } from "@/features/host-metrics/upkeep/upkeep-api";
import type {
  UpkeepCheck,
  UpkeepRun,
} from "../../../../types/host-metrics/upkeep";

afterEach(() => {
  cleanup();
  m.hosts = [];
});

const found = (patch: Partial<UpkeepCheck> = {}): UpkeepCheck => ({
  hostId: 1,
  problem: null,
  error: null,
  warning: null,
  manager: "apt",
  packages: [
    { name: "bash", from: "5.1", to: "5.2" },
    { name: "linux-image-amd64", from: "6.1", to: "6.2" },
  ],
  security: [{ name: "bash", from: "5.1", to: "5.2" }],
  held: 0,
  kernel: true,
  self: false,
  ...patch,
});

const apiOf = (patch: Partial<Record<keyof UpkeepApi, unknown>>) =>
  ({
    check: vi.fn(async () => found()),
    start: vi.fn(async () => ({ runId: "r1", jobId: "j1" })),
    getRun: vi.fn(),
    ...patch,
  }) as unknown as UpkeepApi;

const web = [{ id: 1, name: "web" }];
const button = (name: RegExp) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

describe("updates on a marked host", () => {
  it("asks once before it installs", async () => {
    setCarefulHosts([{ id: 1, name: "web", careful: true }]);
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    const api = apiOf({});
    const onStarted = vi.fn();
    render(
      <UpdatesView
        api={api}
        hosts={web}
        onStarted={onStarted}
        onClose={() => {}}
      />,
    );
    await screen.findByText("linux-image-amd64");
    fireEvent.click(button(/upkeep.updates.install/));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(api.start).not.toHaveBeenCalled();
    ask.mockReturnValueOnce(true);
    fireEvent.click(button(/upkeep.updates.install/));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith("r1"));
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockRestore();
    setCarefulHosts([]);
  });
});

describe("who sees the actions", () => {
  it("needs SSH and edit access", () => {
    expect(canMaintain({ enableSsh: true })).toBe(true);
    expect(canMaintain({ enableSsh: false })).toBe(false);
    const shared = { enableSsh: true, isShared: true };
    expect(canMaintain(shared)).toBe(false);
    expect(canMaintain({ ...shared, permissionLevel: "view" })).toBe(false);
    expect(canMaintain({ ...shared, permissionLevel: "edit" })).toBe(true);
  });

  it("hides the stats page menu from view only people", () => {
    m.hosts = [
      { id: "1", enableSsh: true, isShared: true, permissionLevel: "view" },
      { id: "2", enableSsh: true },
    ];
    const { container, rerender } = render(<UpkeepMenu host={{ id: 1 }} />);
    expect(container.innerHTML).toBe("");
    rerender(<UpkeepMenu host={{ id: 2 }} />);
    expect(button(/upkeep.menu.label/)).toBeTruthy();
  });

  it("offers them on a host and on picked hosts that may be changed", () => {
    const items: { id: string; when: (host: never) => boolean }[] = [];
    const slots: {
      actionId: string;
      when?: (context: Record<string, unknown>) => boolean;
    }[] = [];
    registerUpkeep({
      api: {},
      registerAction: vi.fn(),
      registerHostContextMenuItem: (item: never) => items.push(item),
      registerSlotContribution: (_slot: string, item: never) =>
        slots.push(item),
    } as never);
    expect(items.map((item) => item.id)).toEqual([
      "host-metrics.updates",
      "host-metrics.restart",
      "host-metrics.shutdown",
    ]);
    const mine = { enableSsh: true };
    const seen = { enableSsh: true, isShared: true, permissionLevel: "view" };
    expect(items[0].when(mine as never)).toBe(true);
    expect(items[0].when(seen as never)).toBe(false);
    expect(slots[0].when?.({ hosts: [seen] })).toBe(false);
    expect(slots[0].when?.({ hosts: [seen, mine] })).toBe(true);
  });
});

describe("the list of updates", () => {
  it("shows what will change before anything starts", async () => {
    const api = apiOf({});
    const onStarted = vi.fn();
    render(
      <UpdatesView
        api={api}
        hosts={web}
        onStarted={onStarted}
        onClose={() => {}}
      />,
    );
    expect(await screen.findByText("linux-image-amd64")).toBeTruthy();
    expect(screen.getByText(/upkeep.updates.kernel/)).toBeTruthy();
    expect(api.start).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.queryByText("linux-image-amd64")).toBeNull();
    fireEvent.click(button(/upkeep.updates.install/));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith("r1"));
    expect(api.start).toHaveBeenCalledWith("updates", [1], {
      securityOnly: true,
      passwords: {},
    });
  });

  it("asks again while a check is pending", async () => {
    const check = vi
      .fn()
      .mockResolvedValueOnce(found({ pending: true, packages: [] }))
      .mockResolvedValue(found());
    render(
      <UpdatesView
        api={apiOf({ check })}
        hosts={web}
        onStarted={() => {}}
        onClose={() => {}}
      />,
    );
    expect(await screen.findByText("bash")).toBeTruthy();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("asks for a sudo password and uses it only for that host", async () => {
    const check = vi.fn(
      async (id: number, options: { sudoPassword?: string }) =>
        id === 1 || options.sudoPassword
          ? found({ hostId: id })
          : found({ hostId: id, problem: "password", packages: [] }),
    );
    const api = apiOf({ check });
    render(
      <UpdatesView
        api={api}
        hosts={[...web, { id: 2, name: "db" }]}
        onStarted={() => {}}
        onClose={() => {}}
      />,
    );
    const field = await screen.findByLabelText("upkeep.sudo.label");
    fireEvent.change(field, { target: { value: "hunter2" } });
    fireEvent.click(button(/upkeep.sudo.use/));
    await waitFor(() =>
      expect(screen.queryByLabelText("upkeep.sudo.label")).toBeNull(),
    );
    await waitFor(() =>
      expect(button(/upkeep.updates.install/).disabled).toBe(false),
    );
    fireEvent.click(button(/upkeep.updates.install/));
    await waitFor(() => expect(api.start).toHaveBeenCalled());
    expect(api.start).toHaveBeenCalledWith("updates", [1, 2], {
      securityOnly: false,
      passwords: { 2: "hunter2" },
    });
  });

  it("keeps a password per host when they differ", async () => {
    const right: Record<number, string> = { 1: "one", 2: "two" };
    const check = vi.fn(
      async (id: number, options: { sudoPassword?: string }) =>
        options.sudoPassword === right[id]
          ? found({ hostId: id })
          : found({ hostId: id, problem: "wrong_password", packages: [] }),
    );
    const api = apiOf({ check });
    render(
      <UpdatesView
        api={api}
        hosts={[...web, { id: 2, name: "db" }]}
        onStarted={() => {}}
        onClose={() => {}}
      />,
    );
    for (const names of ["web, db", "db"]) {
      await screen.findByText(`upkeep.sudo.needed {"names":"${names}"}`);
      const field = screen.getByLabelText("upkeep.sudo.label");
      const value = names === "db" ? "two" : "one";
      fireEvent.change(field, { target: { value } });
      fireEvent.click(button(/upkeep.sudo.use/));
    }
    await waitFor(() =>
      expect(button(/upkeep.updates.install/).disabled).toBe(false),
    );
    fireEvent.click(button(/upkeep.updates.install/));
    await waitFor(() => expect(api.start).toHaveBeenCalled());
    expect(api.start).toHaveBeenCalledWith("updates", [1, 2], {
      securityOnly: false,
      passwords: right,
    });
  });

  it("keeps what you type when another host asks too", async () => {
    let second: (check: UpkeepCheck) => void = () => {};
    const locked = { problem: "password" as const, packages: [] };
    const api = apiOf({
      check: vi.fn((id: number) =>
        id === 1
          ? Promise.resolve(found(locked))
          : new Promise((resolve) => (second = resolve)),
      ),
    });
    render(
      <UpdatesView
        api={api}
        hosts={[...web, { id: 2, name: "db" }]}
        onStarted={() => {}}
        onClose={() => {}}
      />,
    );
    const field = (await screen.findByLabelText(
      "upkeep.sudo.label",
    )) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "half typ" } });
    await act(async () => second(found({ ...locked, hostId: 2 })));
    expect(screen.getByText(/upkeep.sudo.needed.*web, db/)).toBeTruthy();
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe("half typ");
  });

  it("drops an older lookup that ends after a newer one", async () => {
    const ends: ((check: UpkeepCheck) => void)[] = [];
    const api = apiOf({
      check: vi.fn(() => new Promise((resolve) => ends.push(resolve))),
    });
    const { result } = renderHook(() => useChecks(api, [1], true));
    act(() => result.current.again([1], "s3cret"));
    await act(async () => ends[1](found()));
    await act(async () => ends[0](found({ problem: "password" })));
    expect(result.current.found.get(1)?.problem).toBeNull();
  });

  it("says why a host can't be reached", async () => {
    const error = "This host's key is not trusted yet";
    const check = async () =>
      found({ problem: "unreachable", error, packages: [] });
    render(
      <UpdatesView
        api={apiOf({ check })}
        hosts={web}
        onStarted={() => {}}
        onClose={() => {}}
      />,
    );
    expect((await screen.findByRole("alert")).textContent).toContain(error);
  });

  it("says so when no security updates wait", async () => {
    render(
      <UpdatesView
        api={apiOf({ check: async () => found({ security: [] }) })}
        hosts={web}
        onStarted={() => {}}
        onClose={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole("checkbox"));
    expect(screen.getByText("upkeep.updates.none")).toBeTruthy();
  });

  it("leaves hosts out that have nothing to install", async () => {
    const api = apiOf({
      check: async (id: number) =>
        id === 1
          ? found()
          : found({ hostId: id, problem: "unsupported", packages: [] }),
    });
    render(
      <UpdatesView
        api={api}
        hosts={[...web, { id: 2, name: "nas" }]}
        onStarted={() => {}}
        onClose={() => {}}
      />,
    );
    expect(
      await screen.findByText("jobs.detail.upkeep.problem.unsupported"),
    ).toBeTruthy();
    await waitFor(() =>
      expect(button(/upkeep.updates.install/).disabled).toBe(false),
    );
    fireEvent.click(button(/upkeep.updates.install/));
    await waitFor(() => expect(api.start).toHaveBeenCalled());
    expect(api.start).toHaveBeenCalledWith("updates", [1], expect.anything());
  });
});

describe("the question before a restart", () => {
  it("names the host and starts nothing on its own", async () => {
    const api = apiOf({ check: async () => found({ self: true }) });
    const onClose = vi.fn();
    render(
      <PowerDialog api={api} action="restart" hosts={web} onClose={onClose} />,
    );
    expect(
      screen.getByRole("heading", { name: /restart.title.*web/ }),
    ).toBeTruthy();
    expect(await screen.findByText(/restart.self.*web/)).toBeTruthy();
    expect(api.start).not.toHaveBeenCalled();
    fireEvent.click(button(/restart.confirm/));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.start).toHaveBeenCalledWith("restart", [1], {
      passwords: {},
    });
  });

  it("says which hosts are marked, without a second question", async () => {
    setCarefulHosts([{ id: 1, name: "web", careful: true }]);
    const { container } = render(
      <PowerDialog
        api={apiOf({})}
        action="restart"
        hosts={web}
        onClose={() => {}}
      />,
    );
    expect(container.ownerDocument.body.textContent).toContain("web");
    setCarefulHosts([]);
  });

  it("waits for a sudo password when the host needs one", async () => {
    render(
      <PowerDialog
        api={apiOf({ check: async () => found({ problem: "password" }) })}
        action="shutdown"
        hosts={web}
        onClose={() => {}}
      />,
    );
    expect(await screen.findByLabelText("upkeep.sudo.label")).toBeTruthy();
    expect(button(/shutdown.confirm/).disabled).toBe(true);
    expect(screen.getByText("upkeep.power.shutdown.hint")).toBeTruthy();
  });

  it("uses a typed password without a click on its own button first", async () => {
    const api = apiOf({ check: async () => found({ problem: "password" }) });
    render(
      <PowerDialog api={api} action="restart" hosts={web} onClose={() => {}} />,
    );
    fireEvent.change(await screen.findByLabelText("upkeep.sudo.label"), {
      target: { value: "typed-pass" },
    });
    fireEvent.click(button(/restart.confirm/));
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledWith("restart", [1], {
        passwords: { 1: "typed-pass" },
      }),
    );
  });
});

describe("the result of a run", () => {
  const run = (patch: Partial<UpkeepRun> = {}): UpkeepRun => ({
    id: "r1",
    jobId: "j1",
    action: "updates",
    securityOnly: false,
    startedAt: "2026-12-29T10:00:00.000Z",
    endedAt: "2026-12-29T10:01:00.000Z",
    state: "done",
    hosts: [
      {
        hostId: 1,
        hostName: "web",
        state: "ok",
        problem: null,
        error: null,
        warning: null,
        output: "Setting up bash",
        durationMs: 61_000,
        rebootNeeded: true,
      },
      {
        hostId: 2,
        hostName: "db",
        state: "failed",
        problem: "failed",
        error: "E: No space left",
        warning: null,
        output: "E: No space left",
        durationMs: 5000,
        rebootNeeded: null,
      },
    ],
    ...patch,
  });

  it("shows each host, its output, and offers a restart or another try", async () => {
    const onAgain = vi.fn();
    render(
      <RunView
        api={apiOf({ getRun: async () => run() })}
        runId="r1"
        onAgain={onAgain}
        onClose={() => {}}
      />,
    );
    expect(await screen.findByText("1m 1s")).toBeTruthy();
    expect(screen.getByText("E: No space left")).toBeTruthy();
    fireEvent.click(screen.getByText("web"));
    expect(await screen.findByText("Setting up bash")).toBeTruthy();
    fireEvent.click(button(/restart.confirm/));
    expect(onAgain).toHaveBeenCalledWith("restart", [1]);
    fireEvent.click(button(/upkeep.run.again/));
    expect(onAgain).toHaveBeenCalledWith("updates", [2]);
  });

  it("says when the details are gone", async () => {
    const getRun = async () => {
      throw Object.assign(new Error("404"), { response: { status: 404 } });
    };
    render(
      <RunView
        api={apiOf({ getRun })}
        runId="r1"
        onAgain={() => {}}
        onClose={() => {}}
      />,
    );
    await act(async () => {});
    expect(screen.getByRole("alert").textContent).toContain("upkeep.run.gone");
  });
});
