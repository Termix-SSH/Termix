import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoginHistory } from "@/settings/server/LoginHistory";

const { getLoginHistory } = vi.hoisted(() => ({ getLoginHistory: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLoginHistory,
}));

const entry = (id: number, changes = {}) => ({
  id,
  createdAt: "2026-12-20T18:00:00.000Z",
  success: true,
  method: "password",
  ipAddress: `192.0.2.${id}`,
  device: "Firefox on Linux",
  reason: null,
  ...changes,
});

beforeEach(() => {
  getLoginHistory.mockReset();
});
afterEach(cleanup);

it("shows good and failed sign ins with address, device and method", async () => {
  getLoginHistory.mockResolvedValue([
    entry(3, { success: false, reason: "wrong_password" }),
    entry(2, { success: false, reason: "account_disabled", method: "ldap" }),
    entry(1),
  ]);
  render(<LoginHistory userId="u2" />);
  expect(
    await screen.findByText("settings.account.loginWrongPassword"),
  ).toBeTruthy();
  expect(screen.getByText("settings.account.loginRefused")).toBeTruthy();
  expect(screen.getByText("settings.account.loginOk")).toBeTruthy();
  expect(screen.getAllByText(/192\.0\.2\.3/)).not.toHaveLength(0);
  expect(screen.getAllByText(/LDAP/)).not.toHaveLength(0);
  expect(getLoginHistory).toHaveBeenCalledWith("u2");
});

it("pages a long list", async () => {
  getLoginHistory.mockResolvedValue(
    Array.from({ length: 12 }, (_, index) => entry(12 - index)),
  );
  render(<LoginHistory />);
  expect(await screen.findAllByText(/192\.0\.2\.12/)).not.toHaveLength(0);
  expect(screen.queryByText(/192\.0\.2\.1$/)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "common.next" }));
  expect(screen.queryByText(/192\.0\.2\.12/)).toBeNull();
  expect(screen.getAllByText(/192\.0\.2\.1$/)).not.toHaveLength(0);
});

it("says so when the list is empty or does not load", async () => {
  getLoginHistory.mockResolvedValue([]);
  render(<LoginHistory />);
  expect(await screen.findByText("settings.account.loginNone")).toBeTruthy();
  cleanup();
  getLoginHistory.mockRejectedValue(new Error("offline"));
  render(<LoginHistory />);
  expect(
    await screen.findByText("settings.account.loginHistoryFailed"),
  ).toBeTruthy();
});
