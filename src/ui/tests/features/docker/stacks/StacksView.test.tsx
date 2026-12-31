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
    listStacks: vi.fn(),
    createStack: vi.fn(async () => {}),
    createGitStack: vi.fn(async () => {}),
    checkGitStacks: vi.fn(async () => {}),
  },
  mobile: false,
  toast: { success: vi.fn(), error: vi.fn() },
  poll: null as null | (() => Promise<boolean>),
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
const translation = vi.hoisted(() => ({
  t: (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
  language: "en",
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => translation,
}));
vi.mock("@/features/docker/docker-api", () => ({
  useDockerApi: () => mocks.docker,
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
vi.mock("@/features/docker/stacks/StackDetail", () => ({
  StackDetail: (p: {
    name: string;
    onBack: () => void;
    onChanged: () => void;
  }) => (
    <div>
      detail:{p.name}
      <button onClick={p.onChanged}>changed</button>
      <button onClick={p.onBack}>back</button>
    </div>
  ),
}));
vi.mock("@/features/docker/stacks/ComposeEditor", () => ({
  ComposeEditor: (p: { value: string; onChange: (v: string) => void }) => (
    <textarea
      aria-label="compose"
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    />
  ),
}));

vi.mock("@/api/credentials-api", () => ({
  getCredentials: vi.fn(async () => []),
}));

import { StacksView } from "@/features/docker/stacks/StacksView";
import { CanChangeContext } from "@/features/docker/can-change";

const stacks = [
  { name: "web", state: "running", running: 2, total: 2, managed: true },
  { name: "db", state: "stopped", running: 0, total: 1, managed: false },
  { name: "half", state: "partial", running: 1, total: 2, managed: true },
  { name: "new", state: "not-deployed", running: 0, total: 1, managed: true },
];

function show() {
  render(
    <StacksView
      sessionId="s1"
      host={{ id: 1, name: "box" } as never}
      nav={<span>nav</span>}
    />,
  );
}

async function poll() {
  await act(async () => {
    await mocks.poll?.();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mobile = false;
  mocks.docker.listStacks.mockResolvedValue({ stacks, root: "/opt/stacks" });
});
afterEach(cleanup);

describe("StacksView for someone who may not change", () => {
  it("has no button for a new stack", async () => {
    mocks.docker.listStacks.mockResolvedValue({ root: "/opt", stacks });
    render(
      <CanChangeContext.Provider value={false}>
        <StacksView
          sessionId="s1"
          host={{ id: 1, name: "box" } as never}
          nav={<span>nav</span>}
        />
      </CanChangeContext.Provider>,
    );
    await poll();
    expect(
      screen.queryByRole("button", { name: "docker.stacks.new" }),
    ).toBeNull();
  });
});

describe("compose stacks list", () => {
  it("lists stacks and filters by state and name", async () => {
    show();
    await poll();
    expect(screen.getByText("web")).toBeTruthy();
    expect(screen.getByText("docker.stacks.external")).toBeTruthy();
    const state = screen.getByLabelText("docker.state");
    for (const [value, name] of [
      ["running", "web"],
      ["stopped", "db"],
      ["issues", "half"],
      ["idle", "new"],
    ]) {
      fireEvent.change(state, { target: { value } });
      expect(screen.getByText(name)).toBeTruthy();
      expect(screen.queryAllByRole("row").length).toBe(2);
    }
    fireEvent.change(state, { target: { value: "all" } });
    fireEvent.change(screen.getByPlaceholderText("docker.stacks.search"), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("docker.stacks.noMatches")).toBeTruthy();
  });

  it("says where stacks live when there are none, and shows load errors", async () => {
    mocks.docker.listStacks.mockResolvedValueOnce({
      stacks: [],
      root: "/srv/compose",
    });
    show();
    await poll();
    expect(
      screen.getByText(/docker\.stacks\.empty.*srv\/compose/),
    ).toBeTruthy();
    mocks.docker.listStacks.mockRejectedValueOnce(new Error("ssh down"));
    fireEvent.click(screen.getByRole("button", { name: "docker.refresh" }));
    await waitFor(() => expect(screen.getByText("ssh down")).toBeTruthy());
    expect(await mocks.poll?.()).toBe(true);
  });

  it("opens a stack and comes back to the list", async () => {
    mocks.mobile = true;
    show();
    await poll();
    const sort = screen.getByRole("button", { name: "docker.name" });
    fireEvent.click(sort);
    const first = () =>
      document.querySelector('[data-slot="list-row"]')?.textContent;
    expect(first()).toContain("db");
    fireEvent.click(sort);
    expect(first()).toContain("web");
    fireEvent.click(screen.getByText("web"));
    expect(screen.getByText("detail:web")).toBeTruthy();
    fireEvent.click(screen.getByText("changed"));
    fireEvent.click(screen.getByText("back"));
    await waitFor(() => expect(screen.getByText("db")).toBeTruthy());
    expect(mocks.docker.listStacks).toHaveBeenCalledTimes(3);
  });

  it("creates a stack with a valid name and opens it", async () => {
    show();
    await poll();
    fireEvent.click(screen.getByRole("button", { name: "docker.stacks.new" }));
    const name = screen.getByPlaceholderText("web-app");
    fireEvent.change(name, { target: { value: "Bad Name" } });
    expect(screen.getByText("docker.stacks.nameInvalid")).toBeTruthy();
    const save = screen.getByRole("button", {
      name: "docker.stacks.create",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(name, { target: { value: "app" } });
    fireEvent.change(screen.getByPlaceholderText("KEY=value"), {
      target: { value: "A=1" },
    });
    mocks.docker.createStack.mockRejectedValueOnce(new Error("exists"));
    fireEvent.click(save);
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("exists"),
    );
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByText("detail:app")).toBeTruthy());
    expect(mocks.docker.createStack).toHaveBeenLastCalledWith("s1", {
      name: "app",
      compose: expect.any(String),
      env: "A=1",
    });
    expect(mocks.toast.success).toHaveBeenCalled();
  });

  it("creates a stack from a Git repo, named after it", async () => {
    show();
    await poll();
    fireEvent.click(screen.getByRole("button", { name: "docker.stacks.new" }));
    fireEvent.click(screen.getByText("docker.stacks.git.fromGit"));
    expect(screen.queryByLabelText("compose")).toBeNull();
    const url = screen.getByPlaceholderText(
      "https://github.com/you/app.git",
    ) as HTMLInputElement;
    fireEvent.change(url, {
      target: { value: "https://example.com/me/blog.git" },
    });
    const name = screen.getByPlaceholderText("web-app") as HTMLInputElement;
    expect(name.value).toBe("blog");
    fireEvent.change(screen.getByPlaceholderText("compose.yaml"), {
      target: { value: "deploy/compose.yaml" },
    });
    const save = screen.getByRole("button", { name: "docker.stacks.create" });
    mocks.docker.createGitStack.mockRejectedValueOnce(new Error("no branch"));
    fireEvent.click(save);
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("no branch"),
    );
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByText("detail:blog")).toBeTruthy());
    expect(mocks.docker.createGitStack).toHaveBeenLastCalledWith("s1", {
      name: "blog",
      url: "https://example.com/me/blog.git",
      branch: undefined,
      composePath: "deploy/compose.yaml",
      credentialId: undefined,
    });
    expect(mocks.docker.createStack).not.toHaveBeenCalled();
  });

  it("checks Git stacks once and marks the ones with an update", async () => {
    const git = (updateAvailable: boolean) => ({
      stacks: [{ ...stacks[0], git: { updateAvailable, checkDue: true } }],
      root: "/opt/stacks",
    });
    mocks.docker.listStacks.mockResolvedValue(git(false));
    mocks.docker.listStacks.mockResolvedValueOnce(git(false));
    mocks.docker.listStacks.mockResolvedValueOnce(git(true));
    show();
    await poll();
    await waitFor(() =>
      expect(
        screen.getByText("docker.stacks.git.updateAvailable"),
      ).toBeTruthy(),
    );
    expect(screen.getByText("docker.stacks.git.source")).toBeTruthy();
    await poll();
    expect(mocks.docker.checkGitStacks).toHaveBeenCalledTimes(1);
  });
});
