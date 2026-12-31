import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  t: (key: string) => key,
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
  copy: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: h.t }),
  usePluginApi: () => h.api,
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: h.copy }));
vi.mock("sonner", () => ({ toast: h.toast }));

import { TotpEnrollment } from "@/features/totp/TotpEnrollment";

function respond(enabled: boolean) {
  h.api.get.mockResolvedValue({ data: { enabled } });
  h.api.post.mockImplementation(async (path: string) => {
    if (path === "setup") return { data: { secret: "S3CR3T", qr_code: "" } };
    if (path === "enable") return { data: { backup_codes: ["a1", "b2"] } };
    return { data: {} };
  });
}

async function show() {
  render(<TotpEnrollment />);
  await act(async () => {});
}

async function click(text: string) {
  await act(async () => {
    fireEvent.click(screen.getByText(text));
  });
}

beforeEach(() => {
  respond(false);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TotpEnrollment", () => {
  it("turns two-step login on with a code and shows backup codes", async () => {
    const create = vi.fn(() => "blob:x");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    await show();
    expect(screen.getByText("enrollment.off")).toBeTruthy();
    await click("enrollment.enable");
    expect(screen.getByText("S3CR3T")).toBeTruthy();
    expect(screen.getByText("enrollment.instructions")).toBeTruthy();

    fireEvent.click(screen.getByText("S3CR3T").nextElementSibling!);
    expect(h.copy).toHaveBeenCalledWith("S3CR3T", { secret: true });
    expect(h.toast.info).toHaveBeenCalledWith("enrollment.secretCopied");

    await click("enrollment.continueVerify");
    const input = screen.getByPlaceholderText("000000");
    fireEvent.change(input, { target: { value: "12a3" } });
    expect((input as HTMLInputElement).value).toBe("123");
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(h.toast.error).toHaveBeenCalledWith("enrollment.enter6Digits");

    fireEvent.change(input, { target: { value: "123456" } });
    await click("enrollment.verify");
    expect(h.api.post).toHaveBeenCalledWith("enable", { totp_code: "123456" });
    expect(screen.getByText("a1")).toBeTruthy();
    expect(h.toast.success).toHaveBeenCalledWith("enrollment.enabledSuccess");

    await click("enrollment.downloadBackup");
    expect(create).toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith("blob:x");

    await click("enrollment.done");
    expect(screen.getByText("enrollment.on")).toBeTruthy();
  });

  it("says when setup or the code fails", async () => {
    await show();
    h.api.post.mockRejectedValueOnce(new Error("x"));
    await click("enrollment.enable");
    expect(h.toast.error).toHaveBeenCalledWith("enrollment.setupFailed");

    await click("enrollment.enable");
    await click("enrollment.continueVerify");
    fireEvent.change(screen.getByPlaceholderText("000000"), {
      target: { value: "654321" },
    });
    h.api.post.mockRejectedValueOnce(new Error("x"));
    await click("enrollment.verify");
    expect(h.toast.error).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("enrollment.backupTitle")).toBeNull();
  });

  it("goes back from verify and closes setup", async () => {
    await show();
    await click("enrollment.enable");
    await click("enrollment.continueVerify");
    await click("common.cancel");
    expect(screen.getByText("enrollment.setupTitle")).toBeTruthy();
    const close = screen
      .getByText("enrollment.setupTitle")
      .parentElement!.querySelector("button")!;
    fireEvent.click(close);
    expect(screen.queryByText("enrollment.setupTitle")).toBeNull();
  });

  it("turns it off with a code when it is on", async () => {
    respond(true);
    await show();
    expect(screen.getByText("enrollment.on")).toBeTruthy();
    await click("enrollment.disable");
    await act(async () => {
      fireEvent.click(screen.getAllByText("enrollment.disableTitle")[1]);
    });
    expect(h.toast.error).toHaveBeenCalledWith("enrollment.codeRequired");

    const box = screen.getAllByText("enrollment.disableTitle")[1];
    fireEvent.change(
      screen.getByPlaceholderText("enrollment.codePlaceholder"),
      {
        target: { value: "111111" },
      },
    );
    h.api.post.mockRejectedValueOnce(new Error("x"));
    await act(async () => {
      fireEvent.click(box);
    });
    expect(h.toast.error).toHaveBeenCalledTimes(2);

    await act(async () => {
      fireEvent.click(screen.getAllByText("enrollment.disableTitle")[1]);
    });
    expect(h.api.post).toHaveBeenLastCalledWith("disable", {
      totp_code: "111111",
    });
    expect(h.toast.success).toHaveBeenCalledWith("enrollment.disabledSuccess");
    expect(screen.getByText("enrollment.off")).toBeTruthy();
  });

  it("cancels turning it off", async () => {
    respond(true);
    await show();
    await click("enrollment.disable");
    fireEvent.change(
      screen.getByPlaceholderText("enrollment.codePlaceholder"),
      {
        target: { value: "1" },
      },
    );
    await click("common.cancel");
    expect(
      screen.queryByPlaceholderText("enrollment.codePlaceholder"),
    ).toBeNull();
  });

  it("adds another device", async () => {
    respond(true);
    await show();
    await click("enrollment.addDevice");
    await click("common.continue");
    expect(h.toast.error).toHaveBeenCalledWith("enrollment.codeRequired");

    fireEvent.change(
      screen.getByPlaceholderText("enrollment.codePlaceholder"),
      {
        target: { value: "222222" },
      },
    );
    h.api.post.mockRejectedValueOnce(new Error("x"));
    await click("common.continue");
    expect(h.toast.error).toHaveBeenCalledTimes(2);

    await click("common.continue");
    expect(h.api.post).toHaveBeenLastCalledWith("setup", {
      credential: "222222",
    });
    expect(screen.getByText("enrollment.addScanInstructions")).toBeTruthy();
    await click("enrollment.done");
    expect(h.toast.success).toHaveBeenCalledWith("enrollment.addSuccess");
    expect(screen.queryByText("enrollment.setupTitle")).toBeNull();
  });

  it("cancels adding a device", async () => {
    respond(true);
    await show();
    await click("enrollment.addDevice");
    await click("common.cancel");
    expect(screen.queryByText("enrollment.addTitle")).toBeNull();
  });

  it("stays off when the status call fails", async () => {
    h.api.get.mockRejectedValue(new Error("x"));
    await show();
    expect(screen.getByText("enrollment.off")).toBeTruthy();
  });
});
