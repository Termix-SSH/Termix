import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const i18n = vi.hoisted(() => ({
  language: "en",
  t: (key: string, opts?: Record<string, unknown>) =>
    opts ? `${key}:${JSON.stringify(opts)}` : key,
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => i18n,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: ({
    children,
    footer,
  }: {
    children: React.ReactNode;
    footer?: React.ReactNode;
  }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));

import { BackupView } from "@/features/import-export/BackupView";

const config = {
  s3: {
    endpoint: "http://minio.lan:9000",
    region: "us-east-1",
    bucket: "backups",
    prefix: "termix/",
    pathStyle: true,
    accessKeyId: "AKIA",
    ca: null,
  },
  schedule: "daily",
  hour: 3,
  zone: "America/Chicago",
  keep: 14,
  hasPassphrase: true,
  lastRunAt: null,
  lastStatus: null,
  lastError: null as string | null,
  nextRunAt: null,
};

const file = {
  key: "termix/termix-hosts-20261223-090000.json",
  size: 10,
  modifiedAt: null,
};

function setup(saved: typeof config | null) {
  const api = {
    get: vi.fn(async (path: string) => ({
      data: path === "/backup" ? { config: saved } : { files: [file] },
    })),
    put: vi.fn(async () => ({ data: {} })),
    post: vi.fn(async () => ({
      data: { hosts: 2, success: 1, updated: 0, failed: 0 },
    })),
  };
  const onRestored = vi.fn();
  render(
    <BackupView api={api as never} onClose={vi.fn()} onRestored={onRestored} />,
  );
  return { api, onRestored };
}

const save = () => screen.getByRole("button", { name: "backup.save" });
const inputs = () => Array.from(document.querySelectorAll("input"));
const byPlaceholder = (text: string) =>
  inputs().find((input) => input.placeholder === text)!;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("BackupView", () => {
  it("saves without sending a saved secret again", async () => {
    const { api } = setup(config);
    await screen.findByText("backup.where");
    fireEvent.click(save());
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    expect(api.put).toHaveBeenCalledWith("/backup", {
      s3: { ...config.s3, ca: "", secretAccessKey: "" },
      schedule: "daily",
      hour: 3,
      zone: "America/Chicago",
      keep: 14,
      passphrase: "",
    });
    expect(toast.success).toHaveBeenCalledWith("backup.saved");
  });

  it("wants a bucket, keys and a passphrase for a new setup", async () => {
    setup(null);
    await screen.findByText("backup.where");
    expect((save() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("backup.files")).toBeNull();
  });

  it("shows why the last run failed", async () => {
    setup({ ...config, lastError: "There is no bucket with that name" });
    expect(
      await screen.findByText("There is no bucket with that name"),
    ).toBeTruthy();
  });

  it("needs the secret again for another endpoint", async () => {
    setup(config);
    await screen.findByText("backup.where");
    fireEvent.change(byPlaceholder("https://minio.example.com:9000"), {
      target: { value: "http://other.lan:9000" },
    });
    expect((save() as HTMLButtonElement).disabled).toBe(true);
  });

  it("runs now and restores a file", async () => {
    const { api, onRestored } = setup(config);
    fireEvent.click(await screen.findByText("backup.runNow"));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('backup.done:{"count":2}'),
    );
    fireEvent.click(await screen.findByText("backup.restore"));
    await waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith("/backup/restore", {
      key: file.key,
      overwrite: false,
    });
  });

  it("keeps what is typed when a backup runs, and restores with it", async () => {
    const { api, onRestored } = setup(config);
    await screen.findByText("backup.where");
    const passphrase = () =>
      byPlaceholder("backup.passphraseKept") as HTMLInputElement;
    fireEvent.change(passphrase(), { target: { value: "the old one" } });
    fireEvent.click(screen.getByText("backup.runNow"));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
    expect(passphrase().value).toBe("the old one");
    fireEvent.click(await screen.findByText("backup.restore"));
    await waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith("/backup/restore", {
      key: file.key,
      overwrite: false,
      passphrase: "the old one",
    });
  });
});
