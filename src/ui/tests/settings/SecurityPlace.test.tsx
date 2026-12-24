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
vi.mock("@/settings/server/AuditLog", () => ({
  AuditLog: () => <div>audit log</div>,
}));
vi.mock("@/settings/server/Sessions", () => ({
  Sessions: () => <div>sessions</div>,
}));
vi.mock("@/settings/server/Tls", () => ({ Tls: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminHostKeySetting", () => {
  it("puts the settings above the long lists", async () => {
    api.getHostKeyPolicy.mockResolvedValue({ trustOnFirstUse: false });
    const { container } = render(<SecurityPlace />);
    await screen.findByText("admin.hostKeyTrust");
    const text = container.textContent ?? "";
    expect(text.indexOf("admin.hostKeyTrust")).toBeLessThan(
      text.indexOf("sessions"),
    );
    expect(text.indexOf("sessions")).toBeLessThan(text.indexOf("audit log"));
  });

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
