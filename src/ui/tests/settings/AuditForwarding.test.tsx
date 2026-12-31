import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const m = vi.hoisted(() => ({
  status: vi.fn(),
  test: vi.fn(),
  load: vi.fn(),
  save: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/api/audit-tools-api", () => ({
  getForwardingStatus: m.status,
  testForwarding: m.test,
}));
vi.mock("@/api/plugins-api", async (original) => ({
  ...(await original<object>()),
  getPluginAdminSettings: m.load,
  updatePluginAdminSettings: m.save,
}));
vi.mock("sonner", () => ({ toast: { error: m.toast } }));
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({
    t: (key: string, values?: { status?: number }) =>
      key.replace("features.audit-tools.forwarding.", "") +
      (values?.status ? ` ${values.status}` : ""),
  }),
}));

import { AuditForwarding } from "@/settings/server/AuditForwarding";
import { PluginSettingsValidationError } from "@/api/plugins-api";

const off = { state: "off", source: null, sentAt: null, failure: null };
const stored = {
  url: "https://siem.test/in",
  token: { set: true },
  alertOnFailure: true,
  allowPrivate: false,
};

beforeEach(() => {
  m.status.mockReset().mockResolvedValue(off);
  m.load.mockReset().mockResolvedValue({ token: { set: false } });
  m.save.mockReset().mockImplementation(async (_id, values) => ({
    ...stored,
    ...values,
    token: { set: true },
  }));
  m.test.mockReset().mockResolvedValue({ ok: true });
  m.toast.mockReset();
});
afterEach(cleanup);

const address = () => screen.findByLabelText<HTMLInputElement>("url");
const token = () => screen.getByLabelText<HTMLInputElement>("token");
const type = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });

describe("AuditForwarding", () => {
  it("saves an address and token, and never shows the token again", async () => {
    render(<AuditForwarding />);
    const url = await address();
    expect(await screen.findByText("off")).toBeTruthy();
    expect(button("common.save").disabled).toBe(true);
    expect(button("test").disabled).toBe(true);

    type(url, " https://siem.test/in ");
    type(token(), "abc");
    fireEvent.click(button("common.save"));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith("audit-tools", {
        url: "https://siem.test/in",
        token: "abc",
        alertOnFailure: true,
        allowPrivate: false,
      }),
    );
    await waitFor(() => expect(token().value).toBe(""));
    expect(token().placeholder).toBe("fields.secretSaved");
    expect(button("common.save").disabled).toBe(true);
  });

  it("keeps a saved token unless the address is cleared", async () => {
    m.load.mockResolvedValue(stored);
    render(<AuditForwarding />);
    type(await address(), "https://siem.test/other");
    fireEvent.click(button("common.save"));
    await waitFor(() => expect(m.save).toHaveBeenCalled());
    expect(m.save.mock.calls[0][1]).not.toHaveProperty("token");

    type(await address(), "");
    fireEvent.click(button("common.save"));
    await waitFor(() => expect(m.save).toHaveBeenCalledTimes(2));
    expect(m.save.mock.calls[1][1]).toMatchObject({ url: "", token: "" });
  });

  it("shows what the server refused in its own words", async () => {
    m.load.mockResolvedValue(stored);
    m.save.mockRejectedValueOnce(
      new PluginSettingsValidationError({ token: "x" } as never),
    );
    render(<AuditForwarding />);
    type(await address(), "https://other.test/");
    fireEvent.click(button("common.save"));
    expect(await screen.findByText("tokenAgain")).toBeTruthy();

    m.save.mockRejectedValueOnce(
      new PluginSettingsValidationError({ url: "x", token: "x" } as never),
    );
    type(token(), "a b");
    fireEvent.click(button("common.save"));
    expect(await screen.findByText("badUrl")).toBeTruthy();
    expect(screen.getByText("badToken")).toBeTruthy();

    m.save.mockRejectedValueOnce(new Error("down"));
    fireEvent.click(button("common.save"));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith("settings.saveFailed"),
    );
  });

  it("tests what is in the form and says how it went", async () => {
    m.load.mockResolvedValue(stored);
    render(<AuditForwarding />);
    await address();
    fireEvent.click(button("test"));
    expect(await screen.findByText("testOk")).toBeTruthy();
    expect(m.test).toHaveBeenLastCalledWith({
      url: "https://siem.test/in",
      allowPrivate: false,
    });

    m.test.mockResolvedValueOnce({
      ok: false,
      error: { code: "status", status: 500 },
    });
    type(token(), "new");
    expect(screen.queryByText("testOk")).toBeNull();
    fireEvent.click(button("test"));
    expect(await screen.findByText("error.status 500")).toBeTruthy();
    expect(m.test.mock.lastCall![0].token).toBe("new");

    m.test.mockResolvedValueOnce({ ok: false, fields: { url: "x" } });
    fireEvent.click(button("test"));
    expect(await screen.findByText("badUrl")).toBeTruthy();

    m.test.mockRejectedValueOnce(new Error("x"));
    fireEvent.click(button("test"));
    await waitFor(() => expect(m.toast).toHaveBeenCalledWith("testFailed"));
  });

  it("shows how forwarding is doing", async () => {
    m.status.mockResolvedValue({
      state: "ok",
      source: "env",
      sentAt: null,
      failure: null,
    });
    const first = render(<AuditForwarding />);
    expect(await screen.findByText("on")).toBeTruthy();
    expect(screen.getByText("nothingYet")).toBeTruthy();
    expect(screen.getByText("fromEnv")).toBeTruthy();
    first.unmount();

    m.status.mockResolvedValue({
      state: "failing",
      source: "settings",
      sentAt: "2026-12-01T10:00:00.000Z",
      failure: { code: "denied", status: 401, since: "2026-12-01T11:00:00Z" },
    });
    render(<AuditForwarding />);
    expect(await screen.findByText("failing")).toBeTruthy();
    expect(screen.getByText("error.denied 401")).toBeTruthy();
    expect(screen.getByText("lastSent")).toBeTruthy();
    expect(screen.queryByText("nothingYet")).toBeNull();
  });

  it("says when the settings can't be read, and tries again", async () => {
    m.load.mockRejectedValueOnce(new Error("x"));
    render(<AuditForwarding />);
    expect(await screen.findByText("settings.loadFailed")).toBeTruthy();
    fireEvent.click(button("settings.tryAgain"));
    expect(await address()).toBeTruthy();
    expect(screen.queryByText("settings.loadFailed")).toBeNull();
  });
});
