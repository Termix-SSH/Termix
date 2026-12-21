import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  logs: vi.fn(),
  actions: vi.fn(),
  users: vi.fn(),
}));

vi.mock("@/api/audit-log-api", () => ({
  getAuditLogs: m.logs,
  getAuditLogActions: m.actions,
}));
vi.mock("@/api/user-management-api", () => ({ getUserList: m.users }));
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

beforeEach(() => {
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
        startDate: "2026-12-01T00:00",
        endDate: "2026-12-02T00:00",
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

  it("keeps the list when a load fails", async () => {
    render(<AuditLog />);
    await screen.findByRole("button", { name: "host update" });
    m.logs.mockRejectedValueOnce(new Error("x"));
    fireEvent.click(screen.getByLabelText("common.refresh"));
    await waitFor(() => expect(m.logs).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "host update" })).toBeTruthy();
  });
});
