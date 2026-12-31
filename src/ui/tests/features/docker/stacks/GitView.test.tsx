import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  docker: {
    stackGit: vi.fn(),
    previewStackGit: vi.fn(),
    pullStackGit: vi.fn(),
    saveStackGit: vi.fn(),
  },
  confirm: vi.fn(async () => true),
  toast: { success: vi.fn(), error: vi.fn() },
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
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/api/credentials-api", () => ({
  getCredentials: vi.fn(async () => [
    { id: 7, name: "token", authType: "password", username: "me" },
    { id: 8, name: "deploy", authType: "key" },
  ]),
}));
vi.mock("@/components/select", () => ({
  Select: (p: {
    value: string;
    onValueChange: (v: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      aria-label="credential"
      value={p.value}
      onChange={(e) => p.onValueChange(e.target.value)}
    >
      {p.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/features/file-manager/components/CodeDiff", () => ({
  CodeDiff: (p: { original: string; modified: string }) => (
    <div>
      diff:{p.original}&gt;{p.modified}
    </div>
  ),
}));

import { GitView } from "@/features/docker/stacks/GitView";
import { nameFromUrl } from "@/features/docker/stacks/git-credentials";
import type { StackGit } from "@/features/docker/types";

const git: StackGit = {
  url: "https://example.com/me/app.git",
  branch: "main",
  composePath: "compose.yaml",
  commit: "1111111aaaa",
  remoteCommit: "1111111aaaa",
  credentialId: null,
  mode: "host",
  checkUpdates: false,
  updateAvailable: false,
  checkedAt: null,
};

const preview = {
  head: "1111111aaaa",
  target: "2222222bbbb",
  commits: [
    {
      id: "2222222bbbb",
      subject: "bump image",
      author: "Sam",
      date: "2026-01-02T03:04:05Z",
    },
  ],
  files: [
    { status: "M", path: "compose.yaml" },
    { status: "A", path: "new.conf" },
    { status: "D", path: "old.conf" },
  ],
  localEdits: [],
  oldCompose: "old",
  newCompose: "new",
};

const onChanged = vi.fn();
const onPulled = vi.fn();

function mount(over: Partial<StackGit> = {}) {
  return render(
    <GitView
      sessionId="s1"
      name="app"
      git={{ ...git, ...over }}
      onChanged={onChanged}
      onPulled={onPulled}
    />,
  );
}

const button = (name: string) => screen.getByRole("button", { name });

async function check() {
  fireEvent.click(button("docker.stacks.git.check"));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirm.mockResolvedValue(true);
  mocks.docker.stackGit.mockResolvedValue({ localEdits: [] });
  mocks.docker.previewStackGit.mockResolvedValue(preview);
  mocks.docker.pullStackGit.mockResolvedValue({});
  mocks.docker.saveStackGit.mockResolvedValue({});
});
afterEach(cleanup);

describe("Git stack repository view", () => {
  it("shows what a pull would change and pulls that commit", async () => {
    mount();
    await screen.findByText("docker.stacks.git.notChecked");
    await check();
    expect(screen.getByText("bump image")).toBeTruthy();
    expect(screen.getByText("new.conf")).toBeTruthy();
    expect(screen.getByText("docker.stacks.git.removed")).toBeTruthy();
    await screen.findByText("diff:old>new");
    expect(mocks.docker.pullStackGit).not.toHaveBeenCalled();
    fireEvent.click(button("docker.stacks.git.pull"));
    await waitFor(() => expect(onPulled).toHaveBeenCalled());
    expect(mocks.docker.pullStackGit).toHaveBeenCalledWith("s1", "app", {
      target: "2222222bbbb",
      local: "block",
    });
  });

  it("says when the branch has nothing new", async () => {
    mocks.docker.previewStackGit.mockResolvedValue({
      ...preview,
      target: preview.head,
    });
    mount({ mode: "termix" });
    await screen.findByText("docker.stacks.git.byTermix");
    await check();
    expect(screen.getByText("docker.stacks.git.upToDate")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "docker.stacks.git.pull" }),
    ).toBeNull();
  });

  it("keeps or throws away local edits, asking before the second", async () => {
    const localEdits = [{ status: "M", path: "compose.yaml" }];
    mocks.docker.stackGit.mockResolvedValue({ localEdits });
    mocks.docker.previewStackGit.mockResolvedValue({ ...preview, localEdits });
    mount();
    await screen.findByText("docker.stacks.git.editsHint");
    await check();
    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click(button("docker.stacks.git.discard"));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect(mocks.docker.pullStackGit).not.toHaveBeenCalled();
    fireEvent.click(button("docker.stacks.git.keepPull"));
    await waitFor(() => expect(onPulled).toHaveBeenCalled());
    expect(mocks.docker.pullStackGit).toHaveBeenLastCalledWith("s1", "app", {
      target: preview.target,
      local: "keep",
    });
    await check();
    fireEvent.click(button("docker.stacks.git.discard"));
    await waitFor(() =>
      expect(mocks.docker.pullStackGit).toHaveBeenLastCalledWith("s1", "app", {
        target: preview.target,
        local: "discard",
      }),
    );
  });

  it("shows errors and looks again after a failed pull", async () => {
    mocks.docker.stackGit.mockRejectedValue(new Error("no host"));
    mount({ updateAvailable: true });
    await screen.findByText("docker.stacks.git.updateAvailable");
    expect(mocks.toast.error).toHaveBeenCalledWith("no host");
    mocks.docker.previewStackGit.mockRejectedValueOnce(new Error("no repo"));
    fireEvent.click(button("docker.stacks.git.check"));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("no repo"),
    );
    await waitFor(() =>
      expect(
        (button("docker.stacks.git.check") as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await check();
    mocks.docker.pullStackGit.mockRejectedValueOnce(new Error("moved"));
    fireEvent.click(button("docker.stacks.git.pull"));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("moved"),
    );
    expect(onPulled).not.toHaveBeenCalled();
    expect(screen.queryByText("bump image")).toBeNull();
  });

  it("saves the branch, the credential and the update check", async () => {
    mount();
    await screen.findByText("docker.stacks.git.notChecked");
    fireEvent.click(button("docker.stacks.git.settings"));
    fireEvent.change(screen.getByDisplayValue("main"), {
      target: { value: " next " },
    });
    fireEvent.click(button("common.save"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mocks.docker.saveStackGit).toHaveBeenCalledWith("s1", "app", {
      branch: "next",
      checkUpdates: false,
    });

    fireEvent.click(button("docker.stacks.git.settings"));
    await screen.findByText("token (me)");
    expect(screen.queryByText("deploy")).toBeNull();
    fireEvent.change(screen.getByLabelText("credential"), {
      target: { value: "7" },
    });
    fireEvent.click(screen.getByText("docker.stacks.git.autoCheck"));
    mocks.docker.saveStackGit.mockRejectedValueOnce(new Error("bad branch"));
    fireEvent.click(button("common.save"));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("bad branch"),
    );
    expect(mocks.docker.saveStackGit).toHaveBeenLastCalledWith("s1", "app", {
      branch: "main",
      checkUpdates: true,
      credentialId: 7,
    });
  });
});

describe("nameFromUrl", () => {
  it("makes a stack name from the last part of a repository URL", () => {
    expect(nameFromUrl("https://example.com/me/My.App.git/")).toBe("my-app");
    expect(nameFromUrl("git@example.com:_web")).toBe("web");
    expect(nameFromUrl("")).toBe("");
  });
});
