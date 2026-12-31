import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";

const api = vi.hoisted(() => ({
  getRestoreState: vi.fn(),
  startRestoreUpload: vi.fn(),
  sendRestorePart: vi.fn(),
  startServerRestore: vi.fn(),
}));
const electron = vi.hoisted(() => ({ isElectron: vi.fn(() => false) }));
vi.mock("@/api/server-backup-api", () => api);
vi.mock("@/lib/electron", () => electron);
// No real waiting between tries and polls.
vi.mock("@/lib/wait", async (original) => ({
  ...(await original<object>()),
  wait: () => new Promise((resolve) => setTimeout(resolve, 0)),
}));
const t = (key: string | string[], values?: Record<string, unknown>) =>
  (Array.isArray(key) ? key[0] : key).replace(/^serverBackup\.restore\./, "") +
  (values ? ` ${String(values.version)}` : "");
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t }),
}));

import { RestoreBackup } from "@/first-run/RestoreBackup";
import { uploadBackup } from "@/first-run/restore-run";

const at = (step: string, more: object = {}) => ({
  available: true,
  step,
  percent: 50,
  code: null,
  undone: null,
  ...more,
});
const file = new File(["0123456789"], "termix-a.tmxbackup");

/** Answers the state requests one after another, then keeps the last. */
function states(...list: unknown[]) {
  for (const one of list.slice(0, -1)) {
    if (one instanceof Error) api.getRestoreState.mockRejectedValueOnce(one);
    else api.getRestoreState.mockResolvedValueOnce(one);
  }
  api.getRestoreState.mockResolvedValue(list.at(-1));
}

function fill(passphrase = "right") {
  fireEvent.change(
    document.querySelector<HTMLInputElement>("input[type=file]")!,
    { target: { files: [file] } },
  );
  fireEvent.change(screen.getByLabelText("passphrase"), {
    target: { value: passphrase },
  });
}
const go = () => fireEvent.click(screen.getByRole("button", { name: "start" }));

beforeEach(() => {
  electron.isElectron.mockReturnValue(false);
  api.startRestoreUpload.mockResolvedValue({ id: "u1", partBytes: 4 });
  api.sendRestorePart.mockImplementation(
    async (_id: string, offset: number, part: Blob) => ({
      received: offset + part.size,
    }),
  );
  api.startServerRestore.mockResolvedValue({ started: true });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("RestoreBackup", () => {
  it("needs a file and a passphrase", async () => {
    states(at("idle"));
    render(<RestoreBackup onBack={vi.fn()} />);
    go();
    expect(screen.getByText("fileNeeded")).toBeTruthy();
    expect(screen.getByText("passphraseNeeded")).toBeTruthy();
    expect(api.startRestoreUpload).not.toHaveBeenCalled();
  });

  it("uploads in parts, restores and waits for the new start", async () => {
    states(
      at("idle"),
      at("checking"),
      at("restoring"),
      at("restarting"),
      new Error("down"),
      { available: false },
    );
    render(<RestoreBackup onBack={vi.fn()} />);
    fill();
    go();
    expect(await screen.findByText("done")).toBeTruthy();
    expect(api.startRestoreUpload).toHaveBeenCalledWith(10);
    expect(api.sendRestorePart.mock.calls.map((call) => call[1])).toEqual([
      0, 4, 8,
    ]);
    expect(api.startServerRestore).toHaveBeenCalledWith({
      id: "u1",
      passphrase: "right",
      encryptionKey: undefined,
    });
    expect(screen.getByText("signIn")).toBeTruthy();
  });

  it("does not send the file again after a wrong passphrase", async () => {
    states(at("idle"), at("failed", { code: "wrongPassphrase" }));
    render(<RestoreBackup onBack={vi.fn()} />);
    fill("wrong");
    go();
    expect(await screen.findByText("error.wrongPassphrase")).toBeTruthy();
    states({ available: false });
    fill("right");
    go();
    expect(await screen.findByText("done")).toBeTruthy();
    expect(api.startRestoreUpload).toHaveBeenCalledTimes(1);
  });

  it("asks for the key when the backup came without it", async () => {
    states(at("idle"), at("failed", { code: "keyNeeded" }));
    render(<RestoreBackup onBack={vi.fn()} />);
    fill();
    go();
    expect(await screen.findByText("error.keyNeeded")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("key"), {
      target: { value: " abc " },
    });
    states({ available: false });
    go();
    await screen.findByText("done");
    expect(api.startServerRestore).toHaveBeenLastCalledWith(
      expect.objectContaining({ encryptionKey: "abc" }),
    );
  });

  it("sends a damaged file again", async () => {
    states(at("idle"), at("failed", { code: "damaged" }));
    render(<RestoreBackup onBack={vi.fn()} />);
    fill();
    go();
    expect(await screen.findByText("error.damaged")).toBeTruthy();
    go();
    await waitFor(() =>
      expect(api.startRestoreUpload).toHaveBeenCalledTimes(2),
    );
  });

  it("says when the restored server did not start", async () => {
    states(
      at("idle"),
      at("restarting"),
      at("idle", { undone: { createdAt: "2026-12-20", version: "27.1.0" } }),
    );
    render(<RestoreBackup onBack={vi.fn()} />);
    fill();
    go();
    expect(await screen.findByText("undone 27.1.0")).toBeTruthy();
  });

  it("picks up a restore that already runs", async () => {
    states(at("restoring"), at("restoring"));
    render(<RestoreBackup onBack={vi.fn()} />);
    expect(await screen.findByText("restoring")).toBeTruthy();
    states(at("restarting"), at("idle"));
    electron.isElectron.mockReturnValue(true);
    expect(await screen.findByText("doneDesktop")).toBeTruthy();
    expect(screen.getByText("open")).toBeTruthy();
  });

  it("says why the upload was refused", async () => {
    states(at("idle"));
    api.startRestoreUpload.mockRejectedValue(new ApiError("", 507, "noSpace"));
    render(<RestoreBackup onBack={vi.fn()} />);
    fill();
    go();
    expect(await screen.findByText("error.noSpace")).toBeTruthy();
    api.startRestoreUpload.mockRejectedValue(new ApiError("", 429));
    go();
    expect(await screen.findByText("error.tooMany")).toBeTruthy();
  });

  it("goes back", () => {
    states(at("idle"));
    const onBack = vi.fn();
    render(<RestoreBackup onBack={onBack} />);
    fireEvent.click(screen.getByText("back"));
    expect(onBack).toHaveBeenCalled();
  });
});

describe("uploadBackup", () => {
  const { signal } = new AbortController();

  it("goes on from what the server has after a break", async () => {
    api.sendRestorePart
      .mockRejectedValueOnce(new ApiError("down", 502))
      .mockResolvedValueOnce({ received: 2 });
    await expect(uploadBackup(file, vi.fn(), signal)).resolves.toBe("u1");
    expect(api.sendRestorePart.mock.calls.map((call) => call[1])).toEqual([
      0, 0, 2, 6,
    ]);
  });

  it("stops when the server refuses a part", async () => {
    api.sendRestorePart.mockRejectedValue(new ApiError("", 404));
    await expect(uploadBackup(file, vi.fn(), signal)).rejects.toThrow();
    expect(api.sendRestorePart).toHaveBeenCalledTimes(1);
  });

  it("gives up when nothing gets through", async () => {
    api.sendRestorePart.mockResolvedValue({ received: 0 });
    await expect(uploadBackup(file, vi.fn(), signal)).rejects.toThrow();
    expect(api.sendRestorePart).toHaveBeenCalledTimes(6);
  });
});
