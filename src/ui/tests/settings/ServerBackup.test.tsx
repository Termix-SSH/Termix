import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BackupError,
  type BackupSchedule,
  type ServerBackupState,
} from "@/api/server-backup-api";

const api = vi.hoisted(() => ({
  getServerBackups: vi.fn(),
  startServerBackup: vi.fn(),
  saveBackupSchedule: vi.fn(),
  runServerBackup: vi.fn(),
  deleteServerBackup: vi.fn(async () => {}),
  downloadServerBackup: vi.fn(async () => {}),
}));
const m = vi.hoisted(() => ({
  stepUp: vi.fn(),
  confirm: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  hosts: vi.fn(async () => [] as string[]),
  setHosts: vi.fn(async (hosts: string[]) => hosts),
  jobs: [] as Array<{ kind: string; state: string }>,
}));
vi.mock("@/api/server-backup-api", async (original) => ({
  ...(await original<object>()),
  ...api,
}));
vi.mock("@/api/private-endpoints-api", () => ({
  getBackupPrivateEndpoints: m.hosts,
  setBackupPrivateEndpoints: m.setHosts,
}));
vi.mock("@/auth/step-up", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requestStepUp: m.stepUp,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/jobs", () => ({
  useAppJobs: () => m.jobs,
  isJobEnded: (job: { state: string }) => job.state !== "running",
}));
vi.mock("sonner", () => ({
  toast: { error: m.error, success: m.success },
}));
const t = (key: string, values?: Record<string, unknown>) =>
  key.replace(/^serverBackup\./, "") +
  (values ? ` ${Object.values(values).join(" ")}` : "");
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t }),
}));

import { ServerBackup } from "@/settings/server/ServerBackup";

const PASS = "a long passphrase";
const off: BackupSchedule = {
  schedule: "off",
  hour: 3,
  zone: "America/Chicago",
  keep: 7,
  recordings: false,
  outsideKeys: false,
  hasPassphrase: false,
  s3: null,
};
const daily: BackupSchedule = {
  ...off,
  schedule: "daily",
  hasPassphrase: true,
};
const bucket = {
  endpoint: "http://minio.lan:9000",
  region: "us-east-1",
  bucket: "backups",
  prefix: "",
  pathStyle: true,
  accessKeyId: "AKIA",
  ca: null,
};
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
  folder: "/data/backups/server",
  schedule: off,
  nextRunAt: null,
  history: [],
  database: { type: "sqlite", canMove: true },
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
  api.runServerBackup.mockResolvedValue({ name: "n", jobId: "j" });
  api.saveBackupSchedule.mockResolvedValue({
    schedule: daily,
    nextRunAt: null,
  });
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
    expect(screen.getByText("passphraseMismatch 12")).toBeTruthy();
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
      new BackupError("", 403, "PASSWORD_REQUIRED"),
    );
    fireEvent.click(screen.getByText("start"));
    expect(await screen.findByText("passwordNeeded")).toBeTruthy();
    type("password", "nope");
    api.startServerBackup.mockRejectedValueOnce(
      new BackupError("", 403, "WRONG_PASSWORD"),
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
      new BackupError("", 403, "STEP_UP_REQUIRED"),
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
      new BackupError("", 403, "STEP_UP_REQUIRED"),
    );
    m.stepUp.mockResolvedValue(false);
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(m.stepUp).toHaveBeenCalled());
    expect(api.startServerBackup).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new BackupError("", 507, "noSpace"), "noSpace 12"],
    [new BackupError("", 429), "tooMany 12"],
    [new Error("gone"), "failed 12"],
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

  it("saves a schedule, and wants a passphrase for it", async () => {
    await open();
    fireEvent.click(screen.getByLabelText("schedule"));
    fireEvent.click(screen.getByRole("option", { name: "schedules.daily" }));
    fireEvent.click(screen.getByText("common.save"));
    expect(screen.getByText("passphraseNeeded 12")).toBeTruthy();
    expect(api.saveBackupSchedule).not.toHaveBeenCalled();
    passphrase();
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() => expect(m.success).toHaveBeenCalledWith("saved"));
    expect(api.saveBackupSchedule).toHaveBeenCalledWith({
      schedule: "daily",
      hour: 3,
      zone: "America/Chicago",
      keep: 7,
      recordings: false,
      outsideKeys: false,
      passphrase: PASS,
    });
  });

  it("backs up with the saved passphrase, saving changes first", async () => {
    await open({ schedule: daily });
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(api.runServerBackup).toHaveBeenCalledTimes(1));
    expect(api.saveBackupSchedule).not.toHaveBeenCalled();
    type("keep", "3");
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(api.runServerBackup).toHaveBeenCalledTimes(2));
    expect(api.saveBackupSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ keep: 3 }),
    );
    expect(api.startServerBackup).not.toHaveBeenCalled();
  });

  it("wants keys for a new bucket and says why it was refused", async () => {
    await open({ schedule: daily });
    fireEvent.click(screen.getByLabelText("s3"));
    fireEvent.click(screen.getByText("common.save"));
    expect(screen.getByText("destinationProblem.bucket 12")).toBeTruthy();
    expect(screen.getByText("secretNeeded 12")).toBeTruthy();
    type("endpoint", "http://minio.lan:9000");
    type("bucket", "backups");
    type("accessKey", "AKIA");
    type("secretKey", "shh");
    api.saveBackupSchedule.mockRejectedValueOnce(
      new BackupError("", 400, "BUCKET", "privateAddress"),
    );
    fireEvent.click(screen.getByText("common.save"));
    expect(
      await screen.findByText("bucketProblem.privateAddress"),
    ).toBeTruthy();
    expect(screen.getByLabelText("privateHosts")).toBeTruthy();
    expect(api.saveBackupSchedule).toHaveBeenLastCalledWith(
      expect.objectContaining({
        s3: expect.objectContaining({
          endpoint: "http://minio.lan:9000",
          pathStyle: true,
          secretAccessKey: "shh",
        }),
      }),
    );
    api.saveBackupSchedule.mockRejectedValueOnce(
      new BackupError("", 400, "DESTINATION", "endpoint"),
    );
    fireEvent.click(screen.getByText("common.save"));
    expect(await screen.findByText("destinationProblem.endpoint")).toBeTruthy();
  });

  it("keeps a saved secret for the same bucket", async () => {
    await open({ schedule: { ...daily, s3: bucket } });
    type("folder", "termix");
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() => expect(api.saveBackupSchedule).toHaveBeenCalled());
    const sent = api.saveBackupSchedule.mock.calls[0][0];
    expect(sent.s3?.prefix).toBe("termix");
    expect(sent.s3.secretAccessKey).toBeUndefined();
    expect(sent.passphrase).toBeUndefined();
  });

  it("shows the last results and the next run", async () => {
    await open({
      nextRunAt: "2026-12-24T09:00:00.000Z",
      history: [
        {
          at: "2026-12-23T09:00:00.000Z",
          trigger: "schedule",
          name: "a",
          size: 1,
          ok: true,
          problem: null,
          copy: "ok",
        },
        {
          at: "2026-12-22T09:00:00.000Z",
          trigger: "now",
          name: null,
          size: null,
          ok: false,
          problem: "noSpace",
          copy: null,
        },
        {
          at: "2026-12-21T09:00:00.000Z",
          trigger: "schedule",
          name: "b",
          size: 1,
          ok: false,
          problem: null,
          copy: "failed",
        },
      ],
    });
    expect(screen.getByText("copied | scheduled")).toBeTruthy();
    expect(screen.getByText("problem.noSpace | byHand")).toBeTruthy();
    expect(screen.getByText("copyFailed | scheduled")).toBeTruthy();
    expect(screen.getByText(/^nextRun /)).toBeTruthy();
  });

  it("shows the database and the command that moves it", async () => {
    await open();
    expect(screen.getByText("SQLite")).toBeTruthy();
    expect(screen.queryByText(/move-database sqlite$/)).toBeNull();
    expect(
      screen.getByText(
        "docker compose run --rm termix termix-recover move-database postgres://termix@db-host:5432/termix",
      ),
    ).toBeTruthy();
    cleanup();
    await open({ database: { type: "mysql", canMove: true } });
    expect(screen.getByText("MySQL")).toBeTruthy();
    expect(screen.getByText(/move-database sqlite$/)).toBeTruthy();
  });

  it("only names the database in the desktop app", async () => {
    await open({ database: { type: "sqlite", canMove: false } });
    expect(screen.getByText("SQLite")).toBeTruthy();
    expect(screen.queryByText(/move-database/)).toBeNull();
  });

  it("says when the list does not load", async () => {
    api.getServerBackups.mockRejectedValue(new Error("no"));
    render(<ServerBackup />);
    expect(await screen.findByText("loadFailed")).toBeTruthy();
  });
});
