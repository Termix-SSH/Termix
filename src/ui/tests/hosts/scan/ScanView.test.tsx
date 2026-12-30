import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScanInfo, ScanRow } from "@/types/host-scan";

const api = vi.hoisted(() => ({
  getScanInfo: vi.fn(),
  startScan: vi.fn(),
  stopScan: vi.fn(async () => {}),
  addScannedHosts: vi.fn(),
  scanErrorCode: vi.fn(() => "publicRange"),
}));
vi.mock("@/api/host-scan-api", () => api);
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => true }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../../shell/mock-shell")).mockShellContext(() => ({
    hosts: { list: [] },
  })),
}));
vi.mock("@/hosts/editor/use-credential-options", () => ({
  useCredentialOptions: () => [],
}));
vi.mock("@/hosts/editor/use-folder-options", () => ({
  useFolderOptions: () => ({ folderPaths: [], folderMeta: new Map() }),
}));

const { ScanView } = await import("@/hosts/scan/ScanView");
const { canAdd, parsePorts } = await import("@/hosts/scan/scan-input");

const row = (over: Partial<ScanRow> = {}): ScanRow => ({
  address: "10.0.0.5",
  name: "nas.lan",
  ports: [{ port: 22, protocol: "ssh", banner: "SSH-2.0-x" }],
  saved: null,
  ...over,
});

const info = (over: Partial<ScanInfo> = {}): ScanInfo => ({
  suggestions: ["192.168.1.0/24"],
  inContainer: false,
  allowPublic: false,
  run: null,
  ...over,
});

beforeEach(() => {
  api.getScanInfo.mockReset().mockResolvedValue(info());
  api.startScan.mockReset();
});

describe("ScanView", () => {
  it("reads ports and knows what can be added", () => {
    expect(parsePorts("22, 3389  5900,")).toEqual([22, 3389, 5900]);
    expect(canAdd(row())).toBe(true);
    expect(canAdd(row({ saved: { id: 1, name: "a" } }))).toBe(false);
    expect(
      canAdd(row({ ports: [{ port: 80, protocol: null, banner: null }] })),
    ).toBe(false);
  });

  it("starts on the first own network and shows a refusal", async () => {
    api.startScan.mockRejectedValue(new Error("refused"));
    render(<ScanView onClose={() => {}} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue("192.168.1.0/24")).toBeTruthy(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "networkScanForm.scan" }),
    );
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(api.startScan).toHaveBeenCalledWith({
      range: "192.168.1.0/24",
      ports: [22, 3389, 5900],
      viaHostId: null,
    });
    expect(screen.getByRole("alert").textContent).toContain(
      "networkScan.error.publicRange",
    );
  });

  it("lists the last scan with what is saved already", async () => {
    api.getScanInfo.mockResolvedValue(
      info({
        run: {
          state: "done",
          error: null,
          range: "10.0.0.0/24",
          ports: [22],
          viaHostId: null,
          done: 1,
          total: 1,
          rows: [row({ saved: { id: 3, name: "Storage" } })],
        },
      }),
    );
    render(<ScanView onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("Storage")).toBeTruthy());
    expect(screen.getByText("SSH 22")).toBeTruthy();
    // Nothing left to add.
    expect(screen.queryByText("networkScanForm.addTitle")).toBeNull();
  });

  it("keeps following a scan after one look failed", async () => {
    vi.useFakeTimers();
    try {
      const run = {
        state: "running" as const,
        error: null,
        range: "10.0.0.0/24",
        ports: [22],
        viaHostId: null,
        done: 1,
        total: 9,
        rows: [],
      };
      api.getScanInfo
        .mockResolvedValueOnce(info({ run }))
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(
          info({ run: { ...run, state: "done", rows: [row()] } }),
        );
      render(<ScanView onClose={() => {}} />);
      for (const ms of [10, 1000, 1000]) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      }
      expect(screen.getByText("SSH 22")).toBeTruthy();
      expect(api.getScanInfo).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
