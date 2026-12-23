import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import type { ServerBackupState } from "@/api/server-backup-api";

const api = vi.hoisted(() => ({
  getServerBackups: vi.fn(),
  startServerBackup: vi.fn(),
  deleteServerBackup: vi.fn(async () => {}),
  downloadServerBackup: vi.fn(async () => {}),
}));
const m = vi.hoisted(() => ({
  stepUp: vi.fn(),
  confirm: vi.fn(),
  error: vi.fn(),
  jobs: [] as Array<{ kind: string; state: string }>,
}));
vi.mock("@/api/server-backup-api", () => api);
vi.mock("@/auth/StepUpPrompt", () => ({ requestStepUp: m.stepUp }));
vi.mock("@/components/surface/surface-scope", () => ({
  useConfirm: () => m.confirm,
}));
vi.mock("@/jobs", () => ({
  useAppJobs: () => m.jobs,
  isJobEnded: (job: { state: string }) => job.state !== "running",
}));
vi.mock("sonner", () => ({ toast: { error: m.error } }));
const t = (key: string, values?: Record<string, unknown>) =>
  key.replace(/^serverBackup\./, "") +
  (values ? ` ${Object.values(values).join(" ")}` : "");
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t }),
}));

import { ServerBackup } from "@/settings/server/ServerBackup";

const PASS = "a long passphrase";
const state: ServerBackupState = {
  backups: [
    {
      name: "termix-a.tmxbackup",
      size: 2048,
      createdAt: "2026-12-20T10:00:00.000Z",
    },
  ],
  size: { data: 1024, recordings: 0 },
  outsideKeys: [],
  freeBytes: 1024 ** 3,
  running: false,
};

async function open(patch: Partial<ServerBackupState> = {}) {
  api.getServerBackups.mockResolvedValue({ ...state, ...patch });
  render(<ServerBackup />);
  await screen.findByText("start");
}
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const passphrase = () => {
  type("passphrase", PASS);
  type("passphraseAgain", PASS);
};

beforeEach(() => {
  m.jobs = [];
  api.startServerBackup.mockResolvedValue({ name: "n", jobId: "j" });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ServerBackup", () => {
  it("wants a long passphrase typed twice", async () => {
    await open();
    type("passphrase", "short");
    fireEvent.click(screen.getByText("start"));
    expect(screen.getByText("passphraseShort 12")).toBeTruthy();
    type("passphrase", PASS);
    fireEvent.click(screen.getByText("start"));
    expect(screen.getByText("passphraseMismatch")).toBeTruthy();
    expect(api.startServerBackup).not.toHaveBeenCalled();
  });

  it("starts a backup and forgets the passphrase", async () => {
    await open();
    expect(screen.queryByLabelText("recordings")).toBeNull();
    expect(screen.queryByLabelText("outsideKeys")).toBeNull();
    passphrase();
    fireEvent.click(screen.getByText("start"));
    await waitFor(() =>
      expect(api.startServerBackup).toHaveBeenCalledWith({
        passphrase: PASS,
        recordings: false,
        outsideKeys: false,
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("passphrase") as HTMLInputElement).value,
      ).toBe(""),
    );
    expect(api.getServerBackups).toHaveBeenCalledTimes(2);
  });

  it("asks about recordings and keys from outside only when there are some", async () => {
    await open({
      size: { data: 1024, recordings: 4096 },
      outsideKeys: ["ENCRYPTION_KEY"],
    });
    expect(screen.getByText("outsideKeysHint ENCRYPTION_KEY")).toBeTruthy();
    expect(screen.getByText("size 1.0 KB")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("recordings"));
    expect(screen.getByText("size 5.0 KB")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("outsideKeys"));
    passphrase();
    fireEvent.click(screen.getByText("start"));
    await waitFor(() =>
      expect(api.startServerBackup).toHaveBeenCalledWith({
        passphrase: PASS,
        recordings: true,
        outsideKeys: true,
      }),
    );
  });

  it("asks for the password when the server wants it", async () => {
    await open();
    passphrase();
    api.startServerBackup.mockRejectedValueOnce(
      new ApiError("", 403, "PASSWORD_REQUIRED"),
    );
    fireEvent.click(screen.getByText("start"));
    expect(await screen.findByText("passwordNeeded")).toBeTruthy();
    type("password", "nope");
    api.startServerBackup.mockRejectedValueOnce(
      new ApiError("", 403, "WRONG_PASSWORD"),
    );
    fireEvent.click(screen.getByText("start"));
    expect(await screen.findByText("wrongPassword")).toBeTruthy();
    type("password", "right");
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(screen.queryByLabelText("password")).toBeNull());
    expect(api.startServerBackup).toHaveBeenLastCalledWith(
      expect.objectContaining({ currentPassword: "right" }),
    );
  });

  it("asks for the second factor, then goes on", async () => {
    await open();
    passphrase();
    api.startServerBackup.mockRejectedValueOnce(
      new ApiError("", 403, "STEP_UP_REQUIRED"),
    );
    m.stepUp.mockResolvedValue(true);
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(api.startServerBackup).toHaveBeenCalledTimes(2));
    expect(m.error).not.toHaveBeenCalled();
  });

  it("does nothing more when the second factor is cancelled", async () => {
    await open();
    passphrase();
    api.startServerBackup.mockRejectedValue(
      new ApiError("", 403, "STEP_UP_REQUIRED"),
    );
    m.stepUp.mockResolvedValue(false);
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(m.stepUp).toHaveBeenCalled());
    expect(api.startServerBackup).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new ApiError("", 507, "noSpace"), "noSpace 12"],
    [new ApiError("", 429), "tooMany 12"],
    [new Error("gone"), "startFailed 12"],
  ])("says why it did not start", async (error, text) => {
    await open();
    passphrase();
    api.startServerBackup.mockRejectedValue(error);
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(m.error).toHaveBeenCalledWith(text));
  });

  it("waits while a backup runs", async () => {
    m.jobs = [{ kind: "server_backup", state: "running" }];
    api.getServerBackups.mockResolvedValue(state);
    render(<ServerBackup />);
    const button = await screen.findByRole("button", { name: "running" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("downloads and deletes a backup", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "download" }));
    expect(api.downloadServerBackup).toHaveBeenCalledWith("termix-a.tmxbackup");
    m.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "common.delete" }));
    await waitFor(() => expect(m.confirm).toHaveBeenCalled());
    expect(api.deleteServerBackup).not.toHaveBeenCalled();
    m.confirm.mockResolvedValueOnce(true);
    api.getServerBackups.mockResolvedValue({ ...state, backups: [] });
    fireEvent.click(screen.getByRole("button", { name: "common.delete" }));
    expect(await screen.findByText("none")).toBeTruthy();
    expect(api.deleteServerBackup).toHaveBeenCalledWith("termix-a.tmxbackup");
  });

  it("says when the list does not load", async () => {
    api.getServerBackups.mockRejectedValue(new Error("no"));
    render(<ServerBackup />);
    expect(await screen.findByText("loadFailed")).toBeTruthy();
  });
});
