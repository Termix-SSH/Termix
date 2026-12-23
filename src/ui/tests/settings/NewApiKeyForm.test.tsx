import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";

const { createApiKeyMock } = vi.hoisted(() => ({
  createApiKeyMock: vi.fn(),
}));

vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createApiKey: createApiKeyMock,
}));
vi.mock("@/plugin-host/shell-bridge", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  shell: { openRailView: vi.fn() },
}));
vi.mock("@/i18n/i18n", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  changeAppLanguage: vi.fn(),
  normalizeLanguageCode: (code: string) => code,
}));
vi.mock("@/components/theme-provider", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
}));
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => false,
}));

vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@/app-api", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

import { ApiError } from "@/api/client";
import { NewApiKeyForm } from "@/settings/you/NewApiKeyForm";

afterEach(cleanup);

describe("NewApiKeyForm", () => {
  it("keeps the one-time token visible until Done is clicked", async () => {
    createApiKeyMock.mockResolvedValue({
      id: "key-1",
      name: "deploy",
      userId: "user-1",
      username: "user",
      tokenPrefix: "tmx_test",
      token: "tmx_test_secret",
      createdAt: new Date().toISOString(),
      expiresAt: null,
      lastUsedAt: null,
      isActive: true,
    });
    const onOpenChange = vi.fn();

    render(<NewApiKeyForm onDone={onOpenChange} userId="user-1" />);

    fireEvent.change(screen.getByLabelText("settings.account.keyName"), {
      target: { value: "deploy" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings.account.createKey",
      }),
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue("tmx_test_secret")).toBeTruthy();
    });
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "settings.account.done",
      }),
    );
    expect(onOpenChange).toHaveBeenCalledOnce();
  });

  it("passes the chosen scope to createApiKey", async () => {
    createApiKeyMock.mockReset();
    createApiKeyMock.mockResolvedValue({
      id: "key-2",
      name: "automation",
      userId: "user-1",
      username: "user",
      tokenPrefix: "tmx_auto",
      token: "tmx_auto_secret",
      createdAt: new Date().toISOString(),
      expiresAt: null,
      lastUsedAt: null,
      isActive: true,
    });

    render(<NewApiKeyForm onDone={vi.fn()} userId="user-1" />);

    fireEvent.change(screen.getByLabelText("settings.account.keyName"), {
      target: { value: "automation" },
    });
    fireEvent.click(screen.getByLabelText("settings.account.keyScope"));
    const fullOptions = screen.getAllByRole("option", {
      name: "settings.account.scopeFull",
    });
    fireEvent.click(fullOptions[fullOptions.length - 1]);
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings.account.createKey",
      }),
    );

    await waitFor(() => {
      expect(createApiKeyMock).toHaveBeenCalledWith(
        "automation",
        "user-1",
        undefined,
        ["full"],
      );
    });
  });

  it("sends the addresses the key is limited to", async () => {
    createApiKeyMock.mockReset();
    createApiKeyMock.mockRejectedValueOnce(
      new ApiError("bad", 400, "INVALID_ADDRESS"),
    );
    createApiKeyMock.mockResolvedValueOnce({ token: "tmx_limited" });
    render(<NewApiKeyForm onDone={vi.fn()} userId="user-1" />);
    fireEvent.change(screen.getByLabelText("settings.account.keyName"), {
      target: { value: "ci" },
    });
    const list = screen.getByLabelText("settings.account.keyAddresses");
    const create = screen.getByRole("button", {
      name: "settings.account.createKey",
    });
    fireEvent.change(list, { target: { value: "nonsense" } });
    fireEvent.click(create);
    expect(await screen.findByText("settings.addressInvalid")).toBeTruthy();

    fireEvent.change(list, { target: { value: "10.0.0.5\n\n2001:db8::/32" } });
    fireEvent.click(create);
    await waitFor(() =>
      expect(createApiKeyMock).toHaveBeenLastCalledWith(
        "ci",
        "user-1",
        undefined,
        ["read"],
        { allowedAddresses: ["10.0.0.5", "2001:db8::/32"] },
      ),
    );
  });
});
