import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const api = vi.hoisted(() => ({
  listX11Apps: vi.fn(),
  startX11App: vi.fn(async () => ({})),
  stopX11App: vi.fn(async () => {}),
}));

vi.mock("@/features/tunnels/api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
  }),
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
  useHosts: () => ({
    hosts: [{ id: 7, name: "web", ip: "10.0.0.5", enableSsh: true }],
  }),
}));

import { X11AppsView } from "@/features/tunnels/X11AppsView";

const app = {
  id: "a1",
  hostId: 7,
  hostName: "web",
  command: "xclock",
  running: true,
  exitCode: null,
  output: "",
  startedAt: new Date().toISOString(),
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("X11AppsView", () => {
  it("shows the start form and the programs in their own cards", async () => {
    api.listX11Apps.mockResolvedValue({ configured: true, apps: [app] });
    render(<X11AppsView hostId={7} onClose={() => {}} />);
    expect(await screen.findByText("x11.startTitle")).toBeTruthy();
    expect(screen.getByText("x11.programs")).toBeTruthy();
    expect(screen.getByText("xclock")).toBeTruthy();
    expect(screen.getByText("x11.running")).toBeTruthy();
  });

  it("starts a program from the action row once host and command are set", async () => {
    api.listX11Apps.mockResolvedValue({ configured: true, apps: [] });
    render(<X11AppsView hostId={7} onClose={() => {}} />);
    const start = await screen.findByRole("button", { name: "x11.start" });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("x11.command"), {
      target: { value: "xeyes" },
    });
    fireEvent.click(start);
    expect(api.startX11App).toHaveBeenCalledWith(7, "xeyes");
    expect(screen.getByText("x11.empty")).toBeTruthy();
  });

  it("only explains the setup when no X server is set", async () => {
    api.listX11Apps.mockResolvedValue({ configured: false, apps: [] });
    render(<X11AppsView onClose={() => {}} />);
    expect(await screen.findByText("x11.notConfigured")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "x11.start" })).toBe(null);
  });
});
