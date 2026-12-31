import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  logs: vi.fn(),
  actions: vi.fn(),
  users: vi.fn(),
  may: vi.fn(),
  exportLog: vi.fn(),
  last: vi.fn(),
  check: vi.fn(),
  compare: vi.fn(),
  saveFile: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/api/audit-log-api", () => ({
  getAuditLogs: m.logs,
  getAuditLogActions: m.actions,
}));
vi.mock("@/api/user-management-api", () => ({ getUserList: m.users }));
vi.mock("@/api/audit-tools-api", () => ({
  AUDIT_EXPORT_PERMISSION: "audit-tools.export",
  exportAuditLog: m.exportLog,
  getLastAuditCheck: m.last,
  checkAuditLog: m.check,
  compareAuditHash: m.compare,
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: m.may }),
}));
vi.mock("@/lib/save-file", () => ({ saveFile: m.saveFile }));
vi.mock("sonner", () => ({ toast: { error: m.toast } }));
vi.mock("@/shell/ActionSlot", () => ({ ComponentSlot: () => null }));
vi.mock("@/components/panel-layout", () => ({
  Facts: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  ToolbarSelect: (p: {
    label: string;
    options: { value: string; label: string }[];
    value: string;
    onChange: (v: string) => void;
  }) => (
    <select
      aria-label={p.label}
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    >
      {p.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/components/list", () => ({
  ListCard: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ListRow: (p: {
    title: string;
    detail: ReactNode;
    end: ReactNode;
    onSelect: () => void;
  }) => (
    <div>
      <button onClick={p.onSelect}>{p.title}</button>
      {p.detail}
      {p.end}
    </div>
  ),
}));

import { AuditLog } from "@/settings/server/AuditLog";

const entry = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  action: "host_update",
  resourceType: "host",
  resourceName: `host ${id}`,
  username: "admin",
  timestamp: "2026-12-01 10:00:00",
  success: true,
  ...extra,
});

const intact = {
  ok: true,
  checked: 12,
  unchained: 0,
  head: { id: 12, hash: "ab" },
  checkedAt: "2026-12-01T10:00:00.000Z",
};

beforeEach(() => {
  m.may.mockReset().mockReturnValue(false);
  m.exportLog.mockReset();
  m.last.mockReset().mockResolvedValue(null);
  m.check.mockReset().mockResolvedValue(intact);
  m.saveFile.mockReset();
  m.toast.mockReset();
  m.logs.mockReset().mockResolvedValue({
    logs: [
      entry(1, {
        ipAddress: "10.0.0.1",
        resourceId: "42",
        details: '{"a":1}',
      }),
      entry(2, { success: false, errorMessage: "denied", action: "" }),
    ],
    total: 120,
    totalPages: 3,
  });
  m.actions.mockReset().mockResolvedValue({ actions: ["host_update"] });
  m.users.mockReset().mockResolvedValue({
    users: [{ userId: "u1", username: "alice" }],
  });
});

describe("AuditLog", () => {
  it("loads entries, opens one and pages through", async () => {
    render(<AuditLog />);
    expect(
      await screen.findByRole("button", { name: "host update" }),
    ).toBeTruthy();
    expect(m.logs).toHaveBeenLastCalledWith({ page: 1, limit: 50 });
    expect(screen.getByText("unknown")).toBeTruthy();
    expect(await screen.findByText("alice")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "host update" }));
    expect(screen.getByText(/10\.0\.0\.1/)).toBeTruthy();
    expect(screen.getByText(/42/)).toBeTruthy();
    expect(screen.getByText('{"a":1}')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "host update" }));
    expect(screen.queryByText(/10\.0\.0\.1/)).toBeNull();

    fireEvent.click(screen.getByText("unknown"));
    expect(screen.getByText("denied")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("common.next"));
    await waitFor(() =>
      expect(m.logs).toHaveBeenLastCalledWith({ page: 2, limit: 50 }),
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("common.previous") as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByLabelText("common.previous"));
    await waitFor(() =>
      expect(m.logs).toHaveBeenLastCalledWith({ page: 1, limit: 50 }),
    );
    fireEvent.click(screen.getByLabelText("common.refresh"));
    await waitFor(() => expect(m.logs).toHaveBeenCalledTimes(4));
  });

  it("filters, then clears the filters", async () => {
    render(<AuditLog />);
    await screen.findByRole("button", { name: "host update" });
    await screen.findByText("alice");
    fireEvent.change(screen.getByLabelText("admin.auditLogFilterUser"), {
      target: { value: "u1" },
    });
    fireEvent.change(screen.getByLabelText("admin.auditLogFilterAction"), {
      target: { value: "host_update" },
    });
    fireEvent.change(
      screen.getByLabelText("admin.auditLogFilterResourceType"),
      { target: { value: "host" } },
    );
    fireEvent.change(screen.getByLabelText("admin.auditLogFilterStatus"), {
      target: { value: "false" },
    });
    fireEvent.change(screen.getByLabelText("admin.auditLogFilterFrom"), {
      target: { value: "2026-12-01T00:00" },
    });
    fireEvent.change(screen.getByLabelText("admin.auditLogFilterTo"), {
      target: { value: "2026-12-02T00:00" },
    });
    await waitFor(() =>
      expect(m.logs).toHaveBeenLastCalledWith({
        userId: "u1",
        action: "host_update",
        resourceType: "host",
        success: false,
        // Picked in local time, sent as UTC.
        startDate: new Date("2026-12-01T00:00").toISOString(),
        endDate: new Date("2026-12-02T00:00").toISOString(),
        page: 1,
        limit: 50,
      }),
    );
    fireEvent.click(screen.getByText("admin.auditLogClearFilters"));
    await waitFor(() =>
      expect(m.logs).toHaveBeenLastCalledWith({ page: 1, limit: 50 }),
    );
    expect(screen.queryByText("admin.auditLogClearFilters")).toBeNull();
  });

  it("shows the empty line and keeps going when lookups fail", async () => {
    m.logs.mockResolvedValue({ logs: [], total: 0, totalPages: 1 });
    m.actions.mockRejectedValue(new Error("x"));
    m.users.mockRejectedValue(new Error("x"));
    render(<AuditLog />);
    expect(await screen.findByText("admin.auditLogEmpty")).toBeTruthy();
    expect(screen.queryByLabelText("common.next")).toBeNull();
  });

  it("does not call the log empty when it can't be read", async () => {
    m.logs.mockRejectedValueOnce(new Error("x"));
    render(<AuditLog />);
    expect(await screen.findByText("settings.loadFailed")).toBeTruthy();
    expect(screen.queryByText("admin.auditLogEmpty")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "settings.tryAgain" }));
    await screen.findByRole("button", { name: "host update" });
    expect(screen.queryByText("settings.loadFailed")).toBeNull();
  });

  it("keeps the list when a load fails", async () => {
    render(<AuditLog />);
    await screen.findByRole("button", { name: "host update" });
    m.logs.mockRejectedValueOnce(new Error("x"));
    fireEvent.click(screen.getByLabelText("common.refresh"));
    await waitFor(() => expect(m.logs).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "host update" })).toBeTruthy();
  });

  const pick = async (name: string) => {
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "features.audit-tools.export.title" }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  };

  it("hides export and the check without the permission", async () => {
    render(<AuditLog />);
    await screen.findByRole("button", { name: "host update" });
    expect(screen.queryByText("features.audit-tools.export.title")).toBeNull();
    expect(screen.queryByText("features.audit-tools.check.run")).toBeNull();
    expect(m.last).not.toHaveBeenCalled();
  });

  it("exports what is filtered now", async () => {
    m.may.mockImplementation((name) => name === "audit-tools.export");
    const file = new Blob(["x"]);
    m.exportLog.mockResolvedValue({ name: "log.csv", file });
    render(<AuditLog />);
    await screen.findByRole("button", { name: "host update" });
    fireEvent.change(screen.getByLabelText("admin.auditLogFilterStatus"), {
      target: { value: "true" },
    });
    await pick("features.audit-tools.export.csv");
    await waitFor(() =>
      expect(m.saveFile).toHaveBeenCalledWith("log.csv", file),
    );
    expect(m.exportLog).toHaveBeenCalledWith("csv", { success: true });

    m.exportLog.mockRejectedValue(new Error("x"));
    await pick("features.audit-tools.export.ndjson");
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith("features.audit-tools.export.error"),
    );
  });

  it("checks the log and saves the newest hash", async () => {
    m.may.mockReturnValue(true);
    m.last.mockResolvedValue(intact);
    render(<AuditLog />);
    const run = await screen.findByRole("button", {
      name: "features.audit-tools.check.run",
    });
    // Nothing to say about a good check nobody asked for.
    expect(screen.queryByText("features.audit-tools.check.ok")).toBeNull();
    fireEvent.click(run);
    expect(
      await screen.findByText("features.audit-tools.check.ok"),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("features.audit-tools.check.download"));
    const [name, blob] = m.saveFile.mock.calls[0];
    expect(name).toBe("termix-audit-hash-12.json");
    expect(JSON.parse(await (blob as Blob).text())).toEqual({
      id: 12,
      hash: "ab",
      savedAt: "2026-12-01T10:00:00.000Z",
    });

    m.check.mockRejectedValue(new Error("x"));
    fireEvent.click(run);
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith("features.audit-tools.check.failed"),
    );
  });

  it("compares a hash saved before", async () => {
    m.may.mockReturnValue(true);
    m.last.mockResolvedValue(null);
    m.compare.mockResolvedValue({
      ...intact,
      ok: false,
      brokenAt: 12,
      problem: "head_mismatch",
    });
    render(<AuditLog />);
    const input = await screen.findByTestId("audit-hash-file");
    const pick = (text: string) =>
      fireEvent.change(input, {
        target: { files: [new File([text], "hash.json")] },
      });
    for (const text of ["not json", '{"id":"12"}']) {
      m.toast.mockClear();
      pick(text);
      await waitFor(() =>
        expect(m.toast).toHaveBeenCalledWith(
          "features.audit-tools.check.notHash",
        ),
      );
    }
    expect(m.compare).not.toHaveBeenCalled();
    pick('{"id":12,"hash":"ab","savedAt":"x"}');
    expect(
      await screen.findByText(/check\.problem\.head_mismatch/),
    ).toBeTruthy();
    expect(m.compare).toHaveBeenCalledWith({ id: 12, hash: "ab" });
  });

  it("shows a broken hourly check without a click", async () => {
    m.may.mockReturnValue(true);
    m.last.mockResolvedValue({
      ...intact,
      ok: false,
      unchained: 3,
      head: null,
      brokenAt: 7,
      problem: "row_missing",
    });
    render(<AuditLog />);
    expect(
      await screen.findByText("features.audit-tools.check.broken"),
    ).toBeTruthy();
    expect(screen.getByText(/check\.problem\.row_missing/)).toBeTruthy();
    expect(screen.getByText(/check\.older/)).toBeTruthy();
    expect(
      screen.queryByText("features.audit-tools.check.download"),
    ).toBeNull();
  });
});
