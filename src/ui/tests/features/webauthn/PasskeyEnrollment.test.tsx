import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const { api, passkeys, confirm, toast, keyProblem, userInfo } = vi.hoisted(
  () => ({
    userInfo: vi.fn(),
    keyProblem: vi.fn((): string | null => null),
    api: {},
    passkeys: { list: vi.fn(), register: vi.fn(), remove: vi.fn() },
    confirm: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn() },
  }),
);

vi.mock("sonner", () => ({ toast }));
vi.mock("@/api/auth-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserInfo: userInfo,
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  usePluginApi: () => api,
  useTranslation: () => ({ t: (key: string) => `t:${key}` }),
}));
vi.mock("@/features/webauthn/webauthn-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createWebAuthnApi: () => passkeys,
}));
vi.mock("@/auth/key-problems", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  keyProblem,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));

import { PasskeyEnrollment } from "@/features/webauthn/PasskeyEnrollment";

beforeEach(() => {
  userInfo.mockResolvedValue({ is_external: false });
  passkeys.list.mockResolvedValue([
    { id: "a", name: "Laptop", deviceType: "singleDevice", backedUp: false },
    { id: "b", name: "Phone", deviceType: "multiDevice", backedUp: true },
  ]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PasskeyEnrollment", () => {
  it("says a passkey can't sign in an account of an identity provider", async () => {
    userInfo.mockResolvedValue({ is_external: true });
    render(<PasskeyEnrollment />);
    expect(await screen.findByText("t:stepOnly")).toBeTruthy();
    cleanup();
    // With a password too, the passkey alone is enough.
    userInfo.mockResolvedValue({ is_external: true, is_dual_auth: true });
    render(<PasskeyEnrollment />);
    await screen.findByText("Laptop");
    expect(screen.getByText("t:description")).toBeTruthy();
  });

  it("names the passkey type in words", async () => {
    render(<PasskeyEnrollment />);
    expect(await screen.findByText("t:singleDevice")).toBeTruthy();
    expect(screen.getByText("t:synced")).toBeTruthy();
  });

  it("adds a passkey, with a name when none was typed", async () => {
    passkeys.register.mockResolvedValue(undefined);
    render(<PasskeyEnrollment />);
    await screen.findByText("Laptop");
    fireEvent.click(screen.getByText("t:add"));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(passkeys.register).toHaveBeenCalledWith(
      "t:defaultName",
      "preferred",
    );
    passkeys.register.mockRejectedValue(new Error("cancelled"));
    fireEvent.change(screen.getByPlaceholderText("t:namePlaceholder"), {
      target: { value: "Key" },
    });
    fireEvent.click(screen.getByText("t:add"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(passkeys.register).toHaveBeenLastCalledWith("Key", "preferred");
  });

  it("says why instead of a dead button where passkeys can't work", async () => {
    keyProblem.mockReturnValue("address");
    render(<PasskeyEnrollment />);
    expect(await screen.findByText("t:auth.keyProblem.address")).toBeTruthy();
    expect(screen.queryByText("t:add")).toBeNull();
    expect(screen.getByText("Laptop")).toBeTruthy();
    keyProblem.mockReturnValue(null);
  });

  it("removes a passkey only after a yes", async () => {
    confirm.mockResolvedValueOnce(false).mockResolvedValue(true);
    passkeys.remove.mockResolvedValue(undefined);
    render(<PasskeyEnrollment />);
    await screen.findByText("Laptop");
    fireEvent.click(screen.getAllByLabelText("t:delete")[0]);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(passkeys.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByLabelText("t:delete")[0]);
    await waitFor(() => expect(screen.queryByText("Laptop")).toBeNull());
    expect(passkeys.remove).toHaveBeenCalledWith("a");
    passkeys.remove.mockRejectedValue(new Error("no"));
    fireEvent.click(screen.getByLabelText("t:delete"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByText("Phone")).toBeTruthy();
  });
});
