import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  waitFor,
  cleanup,
  fireEvent,
} from "@testing-library/react";

const i18n = vi.hoisted(() => ({
  t: (key: string, opts?: Record<string, unknown>) =>
    opts ? `${key}:${JSON.stringify(opts)}` : key,
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => i18n,
}));

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { FileImportView } from "@/features/import-export/FileImportView";

function setup(result: Record<string, unknown>) {
  const api = { post: vi.fn(async () => ({ data: result })) };
  const onClose = vi.fn();
  const onImported = vi.fn();
  render(
    <FileImportView
      api={api as never}
      onClose={onClose}
      onImported={onImported}
    />,
  );
  // InlineView may draw into a portal, so look in the whole document.
  const input = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  const pickText = (text: string) => {
    const file = new File([text], "hosts.json", { type: "application/json" });
    fireEvent.change(input, { target: { files: [file] } });
  };
  const pick = (hosts: unknown[]) => pickText(JSON.stringify({ hosts }));
  return { api, onClose, onImported, pick, pickText };
}

const host = { ip: "10.0.0.1", port: 22, username: "deploy" };

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("FileImportView", () => {
  it("skips hosts you have unless told to replace them", async () => {
    const { api, pick } = setup({ success: 1, updated: 0, failed: 0 });
    pick([host]);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("switch"));
    pick([host]);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(
      api.post.mock.calls.map(
        (call: unknown[]) => (call[1] as { overwrite: boolean }).overwrite,
      ),
    ).toEqual([false, true]);
  });

  it("sends a whole export in one go and stops past 10000 hosts", async () => {
    const { api, pick } = setup({ success: 500, updated: 0, failed: 0 });
    pick(Array.from({ length: 500 }, () => host));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(
      (api.post.mock.calls[0] as unknown[])[1] as { hosts: unknown[] },
    ).toMatchObject({ hosts: { length: 500 } });
    pick(Array.from({ length: 10_001 }, () => host));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'hosts.importTooMany:{"max":10000}',
      ),
    );
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("says when the file is not JSON", async () => {
    const { api, pickText } = setup({});
    pickText("Host web\n  HostName 10.0.0.2\n");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("fileImport.notJson"),
    );
    expect(api.post).not.toHaveBeenCalled();
  });

  it("says why hosts failed when nothing was imported", async () => {
    const errors = [
      "Host 1: Password required for password authentication",
      "Host 2: Key required for key authentication",
      "Host 3: Missing required fields (ip, port)",
      "Host 4: Missing required fields (ip, port)",
    ];
    const { pick, onClose } = setup({
      success: 0,
      updated: 0,
      failed: 4,
      errors,
    });
    pick([host, host, host, host]);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const [, options] = toast.error.mock.calls[0];
    expect(options.description).toContain(errors[0]);
    expect(options.description).toContain(errors[2]);
    expect(options.description).not.toContain("Host 4");
    expect(options.description).toContain("fileImport.moreErrors");
    expect(toast.success).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("warns with the reasons when some hosts failed", async () => {
    const { pick } = setup({
      success: 1,
      updated: 0,
      failed: 1,
      errors: ["Host 2: Missing required fields (ip, port)"],
    });
    pick([host, host]);
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.warning.mock.calls[0][1]).toEqual({
      description: "Host 2: Missing required fields (ip, port)",
    });
  });

  it("shows a plain success when every host worked", async () => {
    const { pick, onImported } = setup({ success: 2, updated: 0, failed: 0 });
    pick([host, host]);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(onImported).toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("closes from Back without importing", () => {
    const { onClose, api } = setup({});
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(onClose).toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("puts the file and sample in label column rows", () => {
    setup({});
    const rows = document.querySelectorAll("[data-slot=form-row]");
    expect(rows).toHaveLength(3);
    expect(
      screen.getByRole("button", { name: /fileImport.pick/ }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /hosts.downloadSample/ }));
  });
});
