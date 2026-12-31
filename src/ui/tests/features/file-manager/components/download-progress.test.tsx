import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { FileDocument } from "@/features/file-manager/components/FileDocument";
import { DiffViewer } from "@/features/file-manager/components/DiffViewer";
import type { FileItem, SSHHost } from "@/features/file-manager/host-types";

const api = vi.hoisted(() => ({
  downloadSSHFileStream: vi.fn(),
  downloadSSHFile: vi.fn(async () => ({ content: "eA==" })),
  readSSHFile: vi.fn(async () => ({ content: "text", encoding: "utf8" })),
  getSSHStatus: vi.fn(async () => ({ connected: true })),
  connectSSH: vi.fn(),
  writeSSHFile: vi.fn(),
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => api);
vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));
const holder = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("@/jobs", () => ({
  jobsStore: () => holder.store,
}));
import { jobsStore } from "@/jobs";
import { createJobsStore, type JobsStore } from "@/jobs/store";

const jobs = () => (jobsStore() as JobsStore).list();
const byName = (name: string) =>
  jobs().find((job) => job.title.params?.name === name);
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({
    t: (key: string, params?: { name?: string }) =>
      params?.name ? `${key}: ${params.name}` : key,
  }),
}));
vi.mock(
  "@/features/file-manager/components/window-context",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useWindowManager: () => ({
      windows: [{ id: "preview" }],
      closeWindow: vi.fn(),
      maximizeWindow: vi.fn(),
      focusWindow: vi.fn(),
    }),
  }),
);
vi.mock("@/features/file-manager/components/DraggableWindow", () => ({
  DraggableWindow: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/features/file-manager/components/FileViewer", () => ({
  FileViewer: ({ onDownload }: { onDownload: () => void }) => (
    <button onClick={onDownload}>download-preview</button>
  ),
}));
vi.mock("@/features/file-manager/components/CodeDiff.tsx", () => ({
  CodeDiff: () => null,
}));

const file1: FileItem = { name: "one.txt", path: "/one.txt", type: "file" };
const file2: FileItem = { name: "two.txt", path: "/two.txt", type: "file" };
const host = { id: 1, name: "host", ip: "127.0.0.1", port: 22 } as SSHHost;
let transfers: Array<{
  progress: (event: { loaded: number; total?: number }) => void;
  signal?: AbortSignal;
  resolve: () => void;
  reject: (error: Error) => void;
}>;

beforeEach(() => {
  vi.clearAllMocks();
  holder.store = createJobsStore({
    events: {
      want: () => () => undefined,
      on: () => () => undefined,
      onStatus: () => () => undefined,
      stop: () => undefined,
    } as never,
    api: {
      list: async () => [],
      act: async () => {},
      setSpeed: async () => {},
    },
  });
  api.connectSSH.mockReset();
  transfers = [];
  api.downloadSSHFileStream.mockImplementation(
    (_session, _path, progress, signal) =>
      new Promise<void>((resolve, reject) => {
        transfers.push({ progress, signal, resolve, reject });
      }),
  );
});
afterEach(cleanup);

async function open(kind: string) {
  if (kind === "preview") {
    render(
      <FileDocument
        onClose={() => {}}
        file={{ ...file1 }}
        sshSessionId="session"
        sshHost={host}
      />,
    );
    return screen.findByRole("button", { name: "download-preview" });
  }
  render(
    <DiffViewer
      file1={file1}
      file2={file2}
      sshSessionId="session"
      sshHost={host}
    />,
  );
  return screen.findByRole("button", { name: file1.name });
}

describe.each(["preview", "comparison"])("%s download feedback", (kind) => {
  it("ends the job and says why if the connection check fails", async () => {
    const button = await open(kind);
    api.getSSHStatus.mockRejectedValueOnce(new Error("connection failed"));
    api.connectSSH.mockRejectedValueOnce(new Error("connection failed"));
    fireEvent.click(button);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(jobs()[0].state).toBe("failed");
    expect(api.downloadSSHFileStream).not.toHaveBeenCalled();
    expect(toast.loading).not.toHaveBeenCalled();
  });

  it("shows progress as a job and ends it when done", async () => {
    fireEvent.click(await open(kind));
    await waitFor(() => expect(transfers).toHaveLength(1));
    const job = jobs()[0];
    expect(job.state).toBe("running");
    expect(job.title).toEqual({
      key: "jobs.title.downloading",
      params: { name: "one.txt" },
    });
    act(() => transfers[0].progress({ loaded: 50, total: 100 }));
    expect(jobs()[0].percent).toBe(50);
    await act(async () => transfers[0].resolve());
    expect(jobs()[0].state).toBe("done");
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.loading).not.toHaveBeenCalled();
    expect(api.downloadSSHFile).not.toHaveBeenCalled();
  });

  it("fails the job and says why when the download fails", async () => {
    fireEvent.click(await open(kind));
    await waitFor(() => expect(transfers).toHaveLength(1));
    await act(async () => transfers[0].reject(new Error("read failed")));
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("read failed"),
    );
    expect(jobs()[0].state).toBe("failed");
  });

  it("stops the download from the job", async () => {
    fireEvent.click(await open(kind));
    await waitFor(() => expect(transfers).toHaveLength(1));
    const signal = transfers[0].signal!;
    expect(signal.aborted).toBe(false);
    await act(async () => (jobsStore() as JobsStore).act(jobs()[0].id, "stop"));
    expect(signal.aborted).toBe(true);
    act(() => transfers[0].progress({ loaded: 60, total: 100 }));
    await act(async () => transfers[0].reject(new Error("canceled")));
    expect(jobs()[0].state).toBe("stopped");
    expect(toast.error).not.toHaveBeenCalled();
  });
});

it("keeps simultaneous comparison downloads in separate jobs", async () => {
  fireEvent.click(await open("comparison"));
  fireEvent.click(screen.getByRole("button", { name: file2.name }));
  await waitFor(() => expect(transfers).toHaveLength(2));
  act(() => transfers[0].progress({ loaded: 1, total: 4 }));
  act(() => transfers[1].progress({ loaded: 2, total: 4 }));
  expect(byName("one.txt")?.percent).toBe(25);
  expect(byName("two.txt")?.percent).toBe(50);
  await act(async () => {
    transfers[1].resolve();
    transfers[0].resolve();
  });
  expect(byName("one.txt")?.state).toBe("done");
  expect(byName("two.txt")?.state).toBe("done");
});
