import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TermixApp } from "@/app-api";
import { setFileManagerApp } from "@/features/file-manager/api/client";
import { runTask, type TaskPage } from "@/features/file-manager/api/tasks-api";
import { ChecksumSection } from "@/features/file-manager/components/ChecksumSection";
import { digestIn } from "@/features/file-manager/lib/digest-in";
import FollowView from "@/features/file-manager/components/FollowView";
import LinkDialog from "@/features/file-manager/components/LinkDialog";
import { PermissionsDialog } from "@/features/file-manager/components/PermissionsDialog";
import SearchResults from "@/features/file-manager/components/SearchResults";
import { relativeTo } from "@/features/file-manager/lib/relative-to";
import { useFileSearch } from "@/features/file-manager/hooks/useFileSearch";
import {
  appendMarker,
  appendText,
  emptyLog,
  highlightParts,
  matchingLines,
  MAX_LINES,
} from "@/features/file-manager/lib/log-lines";

vi.mock("@/app-api", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values && "count" in values ? `${key}: ${values.count}` : key,
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

let answers: Record<string, unknown>;
let pages: TaskPage[];
const post = vi.fn(async (url: string, _body?: unknown, _config?: unknown) => {
  if (url === "/tasks/poll") {
    const page = pages.shift();
    // Nothing more to say: wait, as the server does.
    if (!page) return new Promise<never>(() => {});
    return { data: page };
  }
  const answer = answers[url];
  if (answer instanceof Error) throw answer;
  return { data: answer ?? {} };
});

const refusal = (status: number, data: object) =>
  Object.assign(new Error("refused"), { response: { status, data } });

const page = (change: Partial<TaskPage>): TaskPage => ({
  events: [],
  cursor: 0,
  done: true,
  ...change,
});

beforeEach(() => {
  answers = { "/search": { taskId: "t1" }, "/follow": { taskId: "t2" } };
  pages = [];
  post.mockClear();
  const client = { post, get: vi.fn() };
  setFileManagerApp({
    api: client,
    apiFor: () => client,
  } as unknown as TermixApp);
});
afterEach(() => {
  cleanup();
  setFileManagerApp(null);
});

const calls = (url: string) =>
  post.mock.calls.filter((call) => call[0] === url);

describe("followed lines", () => {
  it("joins pieces that end in the middle of a line", () => {
    let log = appendText(emptyLog(), "one\ntw");
    log = appendText(log, "o\n\u001b[31mred\u001b[0m\r\n");
    expect(log.lines.map((line) => line.text)).toEqual(["one", "two", "red"]);
    expect(new Set(log.lines.map((line) => line.id)).size).toBe(3);
  });

  it("keeps only the newest lines", () => {
    const log = appendText(
      emptyLog(),
      Array.from({ length: MAX_LINES + 20 }, (_, i) => `l${i}`).join("\n"),
    );
    expect(log.lines).toHaveLength(MAX_LINES);
    expect(log.lines.at(-1)?.text).toBe(`l${MAX_LINES + 19}`);
    expect(appendMarker(log, "reset").lines).toHaveLength(MAX_LINES);
  });

  it("marks and picks matches without caring about case", () => {
    expect(highlightParts("An Error, error", "error")).toEqual([
      { text: "An ", hit: false },
      { text: "Error", hit: true },
      { text: ", ", hit: false },
      { text: "error", hit: true },
    ]);
    const log = appendMarker(appendText(emptyLog(), "ok\nbad\n"), "skipped");
    expect(matchingLines(log.lines, "BAD").map((line) => line.text)).toEqual([
      "bad",
      "",
    ]);
  });
});

describe("tasks", () => {
  it("hands over every page until the last", async () => {
    pages = [
      page({ done: false, cursor: 1, events: [{ kind: "text", data: "a" }] }),
      page({ cursor: 2, events: [{ kind: "text", data: "b" }] }),
    ];
    const seen: string[] = [];
    await runTask(
      "s",
      "/follow",
      { path: "/x" },
      (got) => seen.push(...got.events.map((event) => event.data!)),
      new AbortController().signal,
    );
    expect(seen).toEqual(["a", "b"]);
    expect(calls("/tasks/poll")[1][1]).toEqual({ taskId: "t2", after: 1 });
  });

  it("stops the task on the server when aborted", async () => {
    const abort = new AbortController();
    void runTask("s", "/search", {}, () => {}, abort.signal);
    await waitFor(() => expect(calls("/tasks/poll")).toHaveLength(1));
    abort.abort();
    expect(calls("/tasks/stop")[0][1]).toEqual({ taskId: "t1" });
  });

  it("gives up on a task the server no longer has", async () => {
    post.mockImplementationOnce(async () => ({ data: { taskId: "gone" } }));
    post.mockImplementationOnce(async () => {
      throw refusal(404, {});
    });
    await expect(
      runTask("s", "/search", {}, () => {}, new AbortController().signal),
    ).rejects.toThrow("refused");
  });
});

describe("search", () => {
  it("collects results and says how it ended", async () => {
    pages = [
      page({
        done: false,
        cursor: 1,
        events: [{ kind: "file", path: "/srv/a" }],
      }),
      page({
        cursor: 2,
        events: [{ kind: "file", path: "/srv/b" }],
        truncated: true,
      }),
    ];
    const { result } = renderHook(() => useFileSearch("s", "/srv", "contents"));
    act(() => result.current.start("x"));
    await waitFor(() => expect(result.current.run?.status).toBe("done"));
    expect(result.current.run?.results).toHaveLength(2);
    expect(result.current.run?.truncated).toBe(true);
    expect(calls("/search")[0][1]).toEqual({
      sessionId: "s",
      path: "/srv",
      query: "x",
      mode: "contents",
    });
  });

  it("stops, clears and reports a refusal", async () => {
    const { result } = renderHook(() =>
      useFileSearch("s", "/srv", "subfolders"),
    );
    act(() => result.current.start("x"));
    await waitFor(() => expect(calls("/tasks/poll")).toHaveLength(1));
    act(() => result.current.stop());
    expect(result.current.run?.status).toBe("stopped");
    expect(calls("/tasks/stop")).toHaveLength(1);
    act(() => result.current.clear());
    expect(result.current.run).toBeNull();

    answers["/search"] = refusal(409, { code: "noShell" });
    act(() => result.current.start("x"));
    await waitFor(() => expect(result.current.run?.error).toBe("noShell"));
  });

  it("does nothing for this folder only", () => {
    const { result } = renderHook(() => useFileSearch("s", "/srv", "folder"));
    act(() => result.current.start("x"));
    expect(result.current.run).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("lists matches with their line and opens one", () => {
    const onOpen = vi.fn();
    const onStop = vi.fn();
    render(
      <SearchResults
        run={{
          query: "x",
          root: "/srv",
          scope: "contents",
          status: "running",
          results: [{ kind: "match", path: "/srv/a/b", line: 3, text: "x y" }],
        }}
        onStop={onStop}
        onClose={vi.fn()}
        onOpen={onOpen}
        onShowFolder={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("a/b:3"));
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ line: 3, path: "/srv/a/b" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.wideSearch.stop" }),
    );
    expect(onStop).toHaveBeenCalled();
    expect(relativeTo("/", "/etc/x")).toBe("etc/x");
  });
});

describe("follow view", () => {
  it("shows lines, filters them and marks a rotation", async () => {
    pages = [
      page({
        done: false,
        cursor: 3,
        events: [
          { kind: "text", data: "start\nan error here\n" },
          { kind: "reset" },
          { kind: "text", data: "after\n" },
        ],
      }),
    ];
    const { unmount } = render(<FollowView sessionId="s" path="/var/log/a" />);
    await waitFor(() => expect(screen.getByText("after")).toBeTruthy());
    expect(screen.getByText("fileManager.follow.reset")).toBeTruthy();
    expect(calls("/follow")[0][1]).toEqual({
      sessionId: "s",
      path: "/var/log/a",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.follow.pause" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.follow.resume" }),
    );
    unmount();
    expect(calls("/tasks/stop")).toHaveLength(1);
  });

  it("says why it ended and tries again", async () => {
    pages = [page({ error: "missing" })];
    render(<FollowView sessionId="s" path="/var/log/a" />);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "fileManager.follow.error",
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.follow.retry" }),
    );
    await waitFor(() => expect(calls("/follow")).toHaveLength(2));
  });
});

describe("checksum", () => {
  it("reads the digest out of what was pasted", () => {
    const sha = "A".repeat(64);
    expect(digestIn(`${sha}  file.iso`)).toBe(sha.toLowerCase());
    expect(digestIn(`MD5 (x) = ${"b".repeat(32)}`)).toBe("b".repeat(32));
  });

  it("compares the result with a pasted one", async () => {
    const digest = "c".repeat(40);
    answers["/checksum"] = { checksum: digest, algorithm: "sha1" };
    render(<ChecksumSection sessionId="s" path="/f" />);
    const input = screen.getByRole("textbox");
    // The length picks SHA-1.
    fireEvent.change(input, { target: { value: digest } });
    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.checksum.run" }),
    );
    await waitFor(() =>
      expect(screen.getByText("fileManager.checksum.match")).toBeTruthy(),
    );
    expect(calls("/checksum")[0][1]).toEqual({
      sessionId: "s",
      path: "/f",
      algorithm: "sha1",
    });
    fireEvent.change(input, { target: { value: "d".repeat(40) } });
    expect(screen.getByText("fileManager.checksum.mismatch")).toBeTruthy();
  });

  it("says when the file may not be read", async () => {
    answers["/checksum"] = refusal(403, { error: "Permission denied" });
    render(<ChecksumSection sessionId="s" path="/f" />);
    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.checksum.run" }),
    );
    await waitFor(() =>
      expect(screen.getByText("fileManager.checksum.denied")).toBeTruthy(),
    );
  });
});

describe("links", () => {
  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

  it("creates one with the chosen name and target", async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(
      <LinkDialog
        sessionId="s"
        request={{ folder: "/srv", name: "", target: "/srv/a" }}
        onSaved={onSaved}
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByLabelText("fileManager.links.name"), {
      target: { value: "b" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls("/createLink")[0][1]).toEqual({
      sessionId: "s",
      folder: "/srv",
      name: "b",
      target: "/srv/a",
      relative: true,
    });
  });

  it("shows where a link points and that it is broken", async () => {
    answers["/readLink"] = { target: "../gone", broken: true };
    render(
      <LinkDialog
        sessionId="s"
        request={{ path: "/srv/l" }}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("fileManager.links.broken")).toBeTruthy(),
    );
    fireEvent.change(screen.getByLabelText("fileManager.linkTarget"), {
      target: { value: "/srv/there" },
    });
    save();
    await waitFor(() => expect(calls("/editLink")).toHaveLength(1));
    expect(calls("/editLink")[0][1]).toEqual({
      sessionId: "s",
      path: "/srv/l",
      target: "/srv/there",
      relative: true,
    });
  });
});

describe("folder permissions", () => {
  const folder = {
    name: "etc",
    path: "/etc",
    type: "directory" as const,
    permissions: "drwxr-xr-x",
  };
  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

  it("counts first, then changes everything inside", async () => {
    answers["/treeCount"] = { files: 4, folders: 2, links: 0 };
    answers["/changeTree"] = {
      changed: 6,
      failed: 0,
      errors: [],
      cancelled: false,
    };
    const onChanged = vi.fn();
    render(
      <PermissionsDialog
        open
        file={folder}
        sessionId="s"
        onOpenChange={vi.fn()}
        onSave={vi.fn()}
        onChanged={onChanged}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "fileManager.tree.recursive" }),
    );
    await waitFor(() =>
      expect(screen.getByText("fileManager.tree.count")).toBeTruthy(),
    );
    save();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls("/changeTree")[0][1]).toMatchObject({
      path: "/etc",
      recursive: true,
      items: "both",
      mode: "755",
      smartExecute: true,
      total: 6,
    });
  });

  it("asks for the name of a system folder", async () => {
    answers["/changeTree"] = refusal(409, { code: "system", path: "/etc" });
    const onOpenChange = vi.fn();
    render(
      <PermissionsDialog
        open
        file={folder}
        sessionId="s"
        onOpenChange={onOpenChange}
        onSave={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("fileManager.owner"), {
      target: { value: "root" },
    });
    save();
    const name = await screen.findByLabelText("fileManager.tree.typeName");
    expect(onOpenChange).not.toHaveBeenCalled();
    // Only the owner was given, so the mode is left alone.
    expect(calls("/changeTree")[0][1]).toMatchObject({
      recursive: false,
      owner: "root",
      mode: undefined,
    });
    fireEvent.change(name, { target: { value: "etc" } });
    save();
    await waitFor(() => expect(calls("/changeTree")).toHaveLength(2));
    expect(calls("/changeTree")[1][1]).toMatchObject({ confirmName: "etc" });
  });

  it("keeps the old way for one item with no new owner", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <PermissionsDialog
        open
        file={folder}
        sessionId="s"
        onOpenChange={vi.fn()}
        onSave={onSave}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "fileManager.group | fileManager.write",
      }),
    );
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(folder, "775"));
    expect(post).not.toHaveBeenCalled();
  });

  it("leaves the item alone when nothing was changed", async () => {
    const onSave = vi.fn(async () => {});
    const onOpenChange = vi.fn();
    render(
      <PermissionsDialog
        open
        file={folder}
        onOpenChange={onOpenChange}
        onSave={onSave}
      />,
    );
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    // A save here would take the setuid, setgid or sticky bit away.
    expect(onSave).not.toHaveBeenCalled();
  });

  it("says why when a system folder is refused after the view closed", async () => {
    post.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) =>
          setTimeout(
            () =>
              reject(refusal(409, { code: "system", error: "Name it first" })),
            1700,
          ),
        ),
    );
    const onOpenChange = vi.fn();
    render(
      <PermissionsDialog
        open
        file={folder}
        sessionId="s"
        onOpenChange={onOpenChange}
        onSave={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("fileManager.owner"), {
      target: { value: "root" },
    });
    save();
    await waitFor(
      () => expect(toast.error).toHaveBeenCalledWith("Name it first"),
      { timeout: 4000 },
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
