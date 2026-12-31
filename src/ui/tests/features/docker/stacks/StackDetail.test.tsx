import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  docker: {
    getStack: vi.fn(),
    stackAction: vi.fn(async () => ({ output: "done" })),
    saveStackFile: vi.fn(async () => {}),
    validateStack: vi.fn(async () => ({ valid: true, output: "" })),
    checkGitStacks: vi.fn(async () => {}),
  },
  confirm: vi.fn(async () => true),
  mobile: false,
  toast: { success: vi.fn(), error: vi.fn() },
  poll: null as null | (() => Promise<boolean>),
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
// A stable t, like the real one, so the load effect runs once.
const translation = vi.hoisted(() => ({
  t: (key: string) => key,
  language: "en",
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => translation,
}));
vi.mock("@/features/docker/docker-api", () => ({
  useDockerApi: () => mocks.docker,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => mocks.confirm,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mocks.mobile }));
vi.mock("@/hooks/use-adaptive-polling", () => ({
  useAdaptivePolling: (fn: () => Promise<boolean>) => {
    mocks.poll = fn;
  },
}));
vi.mock("@/components/panel-layout", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ToolbarSelect: (p: {
    label: string;
    value: string;
    onChange: (v: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      aria-label={p.label}
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    >
      {p.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/components/row-actions", () => ({
  RowMenuButton: ({
    actions,
  }: {
    actions: { id: string; label: string; onSelect: () => void }[];
  }) => (
    <div>
      {actions.map((a) => (
        <button key={a.id} onClick={a.onSelect}>
          menu:{a.id}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("@/features/docker/stacks/StackServices", () => ({
  StackServices: (p: {
    names: string[];
    onRun: (a: string, s: string) => void;
    onLogs: (s: string) => void;
    onConsole: (s: string) => void;
  }) => (
    <div>
      services:{p.names.join(",")}
      <button onClick={() => p.onRun("restart", "web")}>svc-restart</button>
      <button onClick={() => p.onLogs("web")}>svc-logs</button>
      <button onClick={() => p.onConsole("db")}>svc-console</button>
    </div>
  ),
}));
vi.mock("@/features/docker/stacks/ComposeEditor", () => ({
  ComposeEditor: (p: {
    value: string;
    onChange: (v: string) => void;
    onSave: () => void;
  }) => (
    <div>
      <textarea
        aria-label="compose"
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
      />
      <button onClick={p.onSave}>editor-save</button>
    </div>
  ),
}));
vi.mock("@/features/docker/stacks/EnvEditor", () => ({
  EnvEditor: (p: { value: string; onChange: (v: string) => void }) => (
    <textarea
      aria-label="env"
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    />
  ),
}));
vi.mock("@/features/docker/stacks/StackEvents", () => ({
  StackEvents: (p: { events: { title: string }[]; onClear: () => void }) => (
    <div>
      events:{p.events.length}
      {p.events.map((e, i) => (
        <span key={i}>{e.title}</span>
      ))}
      <button onClick={p.onClear}>clear-events</button>
    </div>
  ),
}));
vi.mock("@/features/docker/stacks/StackLogs", () => ({
  StackLogs: (p: { initialService: string }) => (
    <div>logs:{p.initialService}</div>
  ),
}));
vi.mock("@/features/docker/components/ConsoleTerminal", () => ({
  ConsoleTerminal: (p: { containerName: string }) => (
    <div>console:{p.containerName}</div>
  ),
}));

vi.mock("@/features/docker/stacks/GitView", () => ({
  GitView: (p: { onPulled: () => void }) => (
    <button onClick={p.onPulled}>git-pulled</button>
  ),
}));

import { CarefulHostContext } from "@/components/surface/careful-confirm";
import { setCarefulHosts } from "@/lib/careful-hosts";
import { StackDetail } from "@/features/docker/stacks/StackDetail";
import { CanChangeContext } from "@/features/docker/can-change";

function stack(over: Record<string, unknown> = {}) {
  return {
    name: "app",
    managed: true,
    composeFile: "/opt/stacks/app/compose.yaml",
    compose: "services: {}",
    env: "A=1",
    declaredServices: ["web", "db"],
    services: [
      { id: "c1", service: "web", state: "running" },
      { id: "c2", service: "db", state: "running" },
    ],
    state: "running",
    running: 2,
    total: 2,
    ...over,
  };
}

const onBack = vi.fn();
const onChanged = vi.fn();

function mount() {
  return render(
    <StackDetail
      sessionId="s1"
      name="app"
      host={{ id: 1, name: "box" } as never}
      onBack={onBack}
      onChanged={onChanged}
    />,
  );
}

function tab(name: string) {
  fireEvent.click(screen.getByRole("tab", { name }));
}

beforeEach(() => {
  mocks.mobile = false;
  mocks.docker.getStack.mockReset().mockResolvedValue(stack());
  mocks.docker.stackAction.mockClear();
  mocks.docker.saveStackFile.mockClear();
  mocks.docker.validateStack.mockClear();
  mocks.docker.checkGitStacks.mockClear();
  mocks.confirm.mockReset().mockResolvedValue(true);
  mocks.toast.success.mockClear();
  mocks.toast.error.mockClear();
  onBack.mockClear();
  onChanged.mockClear();
});

afterEach(() => cleanup());

describe("StackDetail on a marked host", () => {
  const run = (container: HTMLElement, text: string) => {
    const button = [...container.querySelectorAll("button")].find(
      (item) => item.textContent === text,
    )!;
    fireEvent.click(button);
  };
  beforeEach(() => setCarefulHosts([{ id: 1, name: "prod", careful: true }]));
  afterEach(() => setCarefulHosts([]));

  it.each([
    "menu:stop",
    "menu:restart",
    "menu:redeploy",
    "docker.stacks.deploy",
    "svc-restart",
  ])("%s asks once and does nothing on no", async (text) => {
    mocks.confirm.mockResolvedValue(false);
    const { container } = render(
      <CarefulHostContext.Provider value={1}>
        <StackDetail
          sessionId="s1"
          name="app"
          host={{ id: 1, name: "prod" } as never}
          onBack={onBack}
          onChanged={onChanged}
        />
      </CarefulHostContext.Provider>,
    );
    await screen.findByText("services:web,db");
    run(container, text);
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.docker.stackAction).not.toHaveBeenCalled();
    mocks.confirm.mockResolvedValue(true);
    run(container, text);
    await waitFor(() =>
      expect(mocks.docker.stackAction).toHaveBeenCalledTimes(1),
    );
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
  });
});

describe("StackDetail for someone who may not change", () => {
  it("shows the compose file but no env, saving or actions", async () => {
    mocks.docker.getStack.mockResolvedValue(
      stack({ env: null, git: { checkUpdates: false } }),
    );
    render(
      <CanChangeContext.Provider value={false}>
        <StackDetail
          sessionId="s1"
          name="app"
          host={{ id: 1, name: "box" } as never}
          onBack={onBack}
          onChanged={onChanged}
        />
      </CanChangeContext.Provider>,
    );
    await screen.findByText("services:web,db");
    expect(screen.queryByText("docker.stacks.deploy")).toBeNull();
    expect(screen.queryByText("menu:stop")).toBeNull();
    expect(screen.queryByRole("tab", { name: "docker.stacks.env" })).toBeNull();
    expect(
      screen.queryByRole("tab", { name: "docker.stacks.git.tab" }),
    ).toBeNull();
    tab("docker.stacks.compose");
    expect(screen.getByText("docker.stacks.history.open")).toBeTruthy();
    expect(screen.queryByText("docker.stacks.validate")).toBeNull();
    expect(screen.queryByText("common.save")).toBeNull();
    fireEvent.click(screen.getByText("editor-save"));
    expect(mocks.docker.saveStackFile).not.toHaveBeenCalled();
  });
});

describe("StackDetail", () => {
  it("says why a stack did not load and tries again", async () => {
    mocks.docker.getStack.mockRejectedValueOnce(Error("boom"));
    mount();
    fireEvent.click(await screen.findByText("connection.retry"));
    await screen.findByText("services:web,db");
    expect(screen.queryByText("boom")).toBeNull();
  });

  it("shows a Git stack's repository and offers to deploy after a pull", async () => {
    mocks.docker.getStack.mockResolvedValue(
      stack({ git: { checkUpdates: true, updateAvailable: true } }),
    );
    mount();
    await screen.findByText("docker.stacks.git.updateAvailable");
    await waitFor(() =>
      expect(mocks.docker.checkGitStacks).toHaveBeenCalledWith("s1"),
    );
    tab("docker.stacks.git.tab");
    fireEvent.click(await screen.findByText("git-pulled"));
    await waitFor(() =>
      expect(mocks.docker.stackAction).toHaveBeenCalledWith("s1", "app", {
        action: "deploy",
        service: undefined,
      }),
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it("loads the stack and runs actions from the menu", async () => {
    mount();
    await screen.findByText("services:web,db");
    fireEvent.click(screen.getByText("docker.stacks.deploy"));
    await waitFor(() =>
      expect(mocks.docker.stackAction).toHaveBeenCalledWith("s1", "app", {
        action: "deploy",
        service: undefined,
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    for (const id of ["restart", "pause", "redeploy", "pull"]) {
      fireEvent.click(screen.getByText(`menu:${id}`));
      await waitFor(() =>
        expect(mocks.docker.stackAction).toHaveBeenLastCalledWith(
          "s1",
          "app",
          expect.objectContaining({ action: id }),
        ),
      );
    }
    fireEvent.click(screen.getByText("svc-restart"));
    await waitFor(() =>
      expect(mocks.docker.stackAction).toHaveBeenLastCalledWith("s1", "app", {
        action: "restart",
        service: "web",
      }),
    );
  });

  it("asks before stopping the stack Termix runs in", async () => {
    mocks.docker.getStack.mockResolvedValue(stack({ self: true }));
    mocks.confirm.mockResolvedValue(false);
    mount();
    await screen.findByText("services:web,db");
    for (const id of ["stop", "restart", "pause"]) {
      fireEvent.click(screen.getByText(`menu:${id}`));
      await waitFor(() =>
        expect(mocks.confirm).toHaveBeenLastCalledWith(
          expect.objectContaining({ description: "docker.self.stack" }),
        ),
      );
    }
    expect(mocks.docker.stackAction).not.toHaveBeenCalled();
    mocks.confirm.mockResolvedValue(true);
  });

  it("brings a stack down or deletes it after confirming", async () => {
    mount();
    await screen.findByText("services:web,db");
    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText("menu:down"));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.docker.stackAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("menu:down"));
    await waitFor(() =>
      expect(mocks.docker.stackAction).toHaveBeenCalledWith(
        "s1",
        "app",
        expect.objectContaining({ action: "down" }),
      ),
    );
    await waitFor(() => expect(screen.getByText("menu:destroy")).toBeTruthy());
    fireEvent.click(screen.getByText("menu:destroy"));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(mocks.docker.stackAction).toHaveBeenLastCalledWith("s1", "app", {
      action: "destroy",
      service: undefined,
      removeVolumes: true,
      removeFiles: true,
    });
  });

  it("keeps the stack files when asked", async () => {
    mount();
    await screen.findByText("services:web,db");
    mocks.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText("menu:destroy"));
    await waitFor(() =>
      expect(mocks.docker.stackAction).toHaveBeenCalledWith(
        "s1",
        "app",
        expect.objectContaining({ removeFiles: false }),
      ),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(onBack).not.toHaveBeenCalled();
  });

  it("logs a failed action", async () => {
    mocks.docker.stackAction.mockRejectedValueOnce(Error("nope"));
    mount();
    await screen.findByText("services:web,db");
    fireEvent.click(screen.getByText("docker.stacks.deploy"));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "docker.stacks.actionFailed",
      ),
    );
    tab("docker.stacks.events");
    expect(screen.getByText("events:1")).toBeTruthy();
    fireEvent.click(screen.getByText("clear-events"));
    expect(screen.getByText("events:0")).toBeTruthy();
  });

  it("edits, validates and saves the compose file and env", async () => {
    mount();
    await screen.findByText("services:web,db");
    tab("docker.stacks.compose");
    expect(screen.getByText("/opt/stacks/app/compose.yaml")).toBeTruthy();
    fireEvent.click(screen.getByText("docker.stacks.validate"));
    await screen.findByText("docker.stacks.valid");
    mocks.docker.validateStack.mockResolvedValueOnce({
      valid: false,
      output: "bad yaml",
    });
    fireEvent.click(screen.getByText("docker.stacks.validate"));
    await screen.findByText("bad yaml");
    mocks.docker.validateStack.mockResolvedValueOnce({
      valid: false,
      output: "",
    });
    fireEvent.click(screen.getByText("docker.stacks.validate"));
    await screen.findByText("docker.stacks.invalid");
    mocks.docker.validateStack.mockRejectedValueOnce(Error("down"));
    fireEvent.click(screen.getByText("docker.stacks.validate"));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("down"));

    fireEvent.change(screen.getByLabelText("compose"), {
      target: { value: "services: { web: {} }" },
    });
    expect(screen.getByText("docker.stacks.unsaved")).toBeTruthy();
    tab("docker.stacks.env");
    fireEvent.change(screen.getByLabelText("env"), {
      target: { value: "A=2" },
    });
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() =>
      expect(mocks.docker.saveStackFile).toHaveBeenCalledWith(
        "s1",
        "app",
        "env",
        "A=2",
      ),
    );
    expect(mocks.docker.saveStackFile).toHaveBeenCalledWith(
      "s1",
      "app",
      "compose",
      "services: { web: {} }",
    );
    expect(mocks.toast.success).toHaveBeenCalledWith("docker.stacks.saved");
  });

  it("saves and deploys, and reports a failed save", async () => {
    mount();
    await screen.findByText("services:web,db");
    tab("docker.stacks.compose");
    fireEvent.change(screen.getByLabelText("compose"), {
      target: { value: "x: 1" },
    });
    mocks.docker.saveStackFile.mockRejectedValueOnce(Error("disk full"));
    fireEvent.click(screen.getByText("editor-save"));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("disk full"),
    );
    fireEvent.click(screen.getByText("docker.stacks.saveDeploy"));
    await waitFor(() =>
      expect(mocks.docker.stackAction).toHaveBeenCalledWith(
        "s1",
        "app",
        expect.objectContaining({ action: "deploy" }),
      ),
    );
  });

  it("opens logs and the console for a service", async () => {
    mount();
    await screen.findByText("services:web,db");
    fireEvent.click(screen.getByText("svc-logs"));
    expect(screen.getByText("logs:web")).toBeTruthy();
    tab("docker.stacks.overview");
    fireEvent.click(screen.getByText("svc-console"));
    expect(screen.getByText("console:db")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "web" },
    });
    expect(screen.getByText("console:web")).toBeTruthy();
  });

  it("says when nothing runs for the console and hides editors on unmanaged stacks", async () => {
    mocks.docker.getStack.mockResolvedValue(
      stack({
        managed: false,
        services: [{ id: "c1", service: "web", state: "exited" }],
        state: "paused",
      }),
    );
    mount();
    await screen.findByText("services:web,db");
    expect(
      screen.queryByRole("tab", { name: "docker.stacks.compose" }),
    ).toBeNull();
    expect(screen.getByText("menu:unpause")).toBeTruthy();
    // No compose file: nothing that would need one.
    expect(screen.queryByText("menu:redeploy")).toBeNull();
    expect(screen.queryByText("menu:pull")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "docker.stacks.deploy" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "docker.start" }));
    await waitFor(() =>
      expect(mocks.docker.stackAction).toHaveBeenCalledWith("s1", "app", {
        action: "start",
        service: undefined,
      }),
    );
    tab("docker.consoleTab");
    expect(screen.getByText("docker.stacks.noRunning")).toBeTruthy();
  });

  it("records state changes seen while polling", async () => {
    mount();
    await screen.findByText("services:web,db");
    mocks.docker.getStack.mockResolvedValueOnce(
      stack({
        services: [
          { id: "c1", service: "web", state: "exited" },
          { id: "c3", service: "cache", state: "running" },
        ],
      }),
    );
    await act(async () => {
      await mocks.poll!();
    });
    tab("docker.stacks.events");
    expect(screen.getByText("events:3")).toBeTruthy();
  });

  it("shows a missing stack and load errors", async () => {
    mocks.docker.getStack.mockRejectedValueOnce(
      Object.assign(Error("gone"), { status: 404 }),
    );
    mount();
    await screen.findByText("docker.stacks.notFound");
    fireEvent.click(screen.getByRole("button", { name: "common.back" }));
    expect(onBack).toHaveBeenCalled();
    cleanup();
    mocks.docker.getStack.mockRejectedValueOnce(Error("boom"));
    mount();
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("boom"));
  });

  it("uses a select for the views on a phone", async () => {
    mocks.mobile = true;
    mount();
    await screen.findByText("services:web,db");
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "events" },
    });
    expect(screen.getByText("events:0")).toBeTruthy();
  });

  it("says when its services changed, and fails without a word", async () => {
    mount();
    await screen.findByText("services:web,db");
    expect(await act(() => mocks.poll!())).toBe(false);
    mocks.docker.getStack.mockResolvedValue(
      stack({ services: [{ id: "c1", service: "web", state: "exited" }] }),
    );
    expect(await act(() => mocks.poll!())).toBe(true);
    mocks.docker.getStack.mockRejectedValue(new Error("gone"));
    expect(await act(() => mocks.poll!())).toBe(false);
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });
});
