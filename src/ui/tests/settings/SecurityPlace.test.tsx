import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getHostKeyPolicy: vi.fn(),
  updateHostKeyPolicy: vi.fn(),
}));
vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...api,
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import SecurityPlace from "@/settings/server/SecurityPlace";
vi.mock("@/settings/context", () => ({
  useSettings: () => ({ isAdmin: true, viewer: { isAdmin: true } }),
}));
vi.mock("@/settings/server/AuditForwarding", () => ({
  AuditForwarding: () => null,
}));
vi.mock("@/settings/server/AuditLog", () => ({ AuditLog: () => null }));
vi.mock("@/settings/server/Sessions", () => ({ Sessions: () => null }));
vi.mock("@/settings/server/Tls", () => ({ Tls: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminHostKeySetting", () => {
  it("turns trust on first use on", async () => {
    api.getHostKeyPolicy.mockResolvedValue({ trustOnFirstUse: false });
    api.updateHostKeyPolicy.mockResolvedValue({ trustOnFirstUse: true });
    render(<SecurityPlace />);
    expect(await screen.findByText("admin.hostKeyTrust")).toBeTruthy();
    const toggle = await screen.findByRole("switch", {
      name: "admin.hostKeyTrust",
    });
    await vi.waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(toggle);
    await vi.waitFor(() =>
      expect(api.updateHostKeyPolicy).toHaveBeenCalledWith(true),
    );
  });
});

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
