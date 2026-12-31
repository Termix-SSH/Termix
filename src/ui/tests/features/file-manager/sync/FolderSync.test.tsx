import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncTree } from "../../../../../types/folder-sync.js";
import { planSync } from "@/features/file-manager/sync/plan";
import { SurfaceScope } from "@/components/surface/surface-scope";

const mocks = vi.hoisted(() => ({
  scan: vi.fn(),
  run: vi.fn(),
  running: vi.fn(),
  info: vi.fn(),
}));
vi.mock("@/features/file-manager/sync/scan", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  scan: mocks.scan,
}));
vi.mock("@/features/file-manager/sync/run", () => ({
  runSync: mocks.run,
  isSyncRunning: mocks.running,
}));
vi.mock("@/features/file-manager/lib/local-files", () => ({
  getLocalHome: async () => ({ home: "/me", separator: "/" }),
}));
vi.mock("sonner", () => ({
  toast: { info: mocks.info, success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values?.count !== undefined ? `${key}:${String(values.count)}` : key,
  }),
  useSettings: () => ({ values: {} }),
}));

import FolderSync from "@/features/file-manager/sync/FolderSync";
import { ScanError } from "@/features/file-manager/sync/scan";

const K = "sftpTransfer.sync";
const tree = (...paths: string[]): SyncTree => ({
  ignoreCase: false,
  windows: false,
  entries: paths.map((path) => ({ path, type: "file", size: 1, modified: 0 })),
});
const found = (source: SyncTree, target: SyncTree) => ({
  source,
  target,
  hashes: new Map(),
  plan: planSync(source, target),
});

function open() {
  const props = { onClose: vi.fn(), onFinished: vi.fn() };
  render(
    <SurfaceScope kind="tab">
      <FolderSync
        host={{ sessionId: "s", hostId: 1, name: "web" }}
        localPath="/me/site"
        remotePath="/srv/site"
        {...props}
      />
    </SurfaceScope>,
  );
  return props;
}
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const press = (name: string) => fireEvent.click(button(name));
const allowDeletes = () => fireEvent.click(screen.getByRole("switch"));

beforeEach(() => {
  localStorage.clear();
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.run.mockResolvedValue("done");
  mocks.running.mockReturnValue(false);
});
afterEach(cleanup);

describe("FolderSync", () => {
  it("shows a preview first and then does it", async () => {
    const same = found(tree("a", "b", "c"), tree("a", "x"));
    mocks.scan.mockResolvedValue(same);
    const { onClose, onFinished } = open();
    press(`${K}.preview`);
    expect(await screen.findByText("b")).toBeTruthy();
    expect(mocks.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: `${K}.extra 1` }));
    expect(await screen.findByText("x")).toBeTruthy();

    press(`${K}.start`);
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(1));
    // The second look gets the first one, for its hashes.
    expect(mocks.scan.mock.calls[1][4]).toBe(same);
    expect(mocks.run.mock.calls[0][0]).toMatchObject({
      localPath: "/me/site",
      direction: "toHost",
      deleteExtra: false,
    });
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(onFinished).toHaveBeenCalled());
  });

  it("shows a new preview when files changed meanwhile", async () => {
    mocks.scan
      .mockResolvedValueOnce(found(tree("a"), tree()))
      .mockResolvedValueOnce(found(tree("a", "late"), tree()));
    open();
    press(`${K}.preview`);
    await screen.findByText("a");
    press(`${K}.start`);
    expect(await screen.findByText(`${K}.movedOn`)).toBeTruthy();
    expect(screen.getByText("late")).toBeTruthy();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("asks before it deletes, with the count", async () => {
    mocks.scan.mockResolvedValue(
      found(tree("a", "b", "c"), tree("a", "b", "x")),
    );
    open();
    allowDeletes();
    press(`${K}.preview`);
    await screen.findByText("c");
    press(`${K}.start`);
    const ask = await screen.findByText(`${K}.confirmDelete:1`);
    expect(ask).toBeTruthy();
    expect(mocks.run).not.toHaveBeenCalled();
    press("common.cancel");
    await waitFor(() =>
      expect(screen.queryByText(`${K}.confirmDelete:1`)).toBeNull(),
    );
    expect(mocks.run).not.toHaveBeenCalled();

    press(`${K}.start`);
    await screen.findByText(`${K}.confirmDelete:1`);
    fireEvent.click(screen.getByRole("checkbox"));
    const starts = screen.getAllByRole("button", { name: `${K}.start` });
    fireEvent.click(starts.at(-1)!);
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(1));
    expect(mocks.run.mock.calls[0][0]).toMatchObject({ deleteExtra: true });
    expect(mocks.run.mock.calls[0][3]).toMatchObject({ permanent: true });
  });

  it("holds deletes back when the source is empty", async () => {
    mocks.scan.mockResolvedValue(found(tree(), tree("a", "b")));
    open();
    allowDeletes();
    press(`${K}.preview`);
    expect(await screen.findByText(`${K}.emptySource`)).toBeTruthy();
    expect(button(`${K}.start`).disabled).toBe(true);
    press(`${K}.deleteAnyway`);
    expect(screen.queryByText(`${K}.emptySource`)).toBeNull();
    expect(button(`${K}.start`).disabled).toBe(false);
  });

  it("copies without the deletes it holds back", async () => {
    mocks.scan.mockResolvedValue(found(tree("new"), tree("a", "b")));
    open();
    allowDeletes();
    press(`${K}.preview`);
    expect(await screen.findByText(`${K}.mostGone:2`)).toBeTruthy();
    press(`${K}.start`);
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(1));
    expect(mocks.run.mock.calls[0][0]).toMatchObject({ deleteExtra: false });
  });

  it("says what went wrong and goes back to the form", async () => {
    mocks.scan.mockRejectedValue(new ScanError("oldServer", "remote"));
    open();
    press(`${K}.preview`);
    expect(await screen.findByText(`${K}.failed.oldServer`)).toBeTruthy();
    expect(button(`${K}.preview`).disabled).toBe(false);
  });

  it("does not take a bad pattern", () => {
    open();
    fireEvent.change(screen.getAllByRole("textbox").at(-1)!, {
      target: { value: "!keep" },
    });
    expect(screen.getByText(`${K}.ignoreBad`)).toBeTruthy();
    expect(button(`${K}.preview`).disabled).toBe(true);
  });

  it("will not start a second one into the same folder", async () => {
    mocks.scan.mockResolvedValue(found(tree("a"), tree()));
    mocks.running.mockReturnValue(true);
    open();
    press(`${K}.preview`);
    await screen.findByText("a");
    press(`${K}.start`);
    await waitFor(() => expect(mocks.info).toHaveBeenCalled());
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("saves a pair and previews it again with one click", async () => {
    mocks.scan.mockResolvedValue(found(tree("a"), tree()));
    open();
    press(`${K}.savePair`);
    fireEvent.click(await screen.findByText("/me/site > /srv/site"));
    expect(await screen.findByText("a")).toBeTruthy();
    expect(mocks.scan).toHaveBeenCalledTimes(1);
  });
});
