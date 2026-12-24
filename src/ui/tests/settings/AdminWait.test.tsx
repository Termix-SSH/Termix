import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getAdminHoldSettings: vi.fn(),
  getAdminHolds: vi.fn(),
  setAdminHoldMinutes: vi.fn(),
  approveAdminHold: vi.fn(async () => {}),
  cancelAdminHold: vi.fn(async () => {}),
}));
const confirm = vi.hoisted(() => vi.fn(async () => true));
const toast = vi.hoisted(() => ({
  info: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { AdminWaitMinutes, WaitingChanges } from "@/settings/server/AdminWait";

const hold = (id: string, by: string, status = "pending") => ({
  id,
  summary: `change ${id}`,
  requestedBy: by,
  requestedByName: by,
  runsAt: "2026-12-21T12:00:00.000Z",
  status,
});

beforeEach(() => {
  vi.clearAllMocks();
  confirm.mockResolvedValue(true);
});
afterEach(cleanup);

describe("WaitingChanges", () => {
  it("shows nothing while no change waits", async () => {
    api.getAdminHolds.mockResolvedValue([hold("1", "bo", "applied")]);
    const { container } = render(<WaitingChanges userId="me" />);
    await waitFor(() => expect(api.getAdminHolds).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("approves another admin's change, never your own", async () => {
    api.getAdminHolds.mockResolvedValue([hold("1", "bo"), hold("2", "me")]);
    render(<WaitingChanges userId="me" />);
    await screen.findByText("change 1");
    expect(screen.getByText("change 2")).toBeTruthy();
    const approve = screen.getAllByText("settings.security.approve");
    expect(approve).toHaveLength(1);
    fireEvent.click(approve[0]);
    await waitFor(() => expect(api.approveAdminHold).toHaveBeenCalledWith("1"));
    await waitFor(() => expect(api.getAdminHolds).toHaveBeenCalledTimes(2));
  });

  it("cancels after asking, and says when it failed", async () => {
    api.getAdminHolds.mockResolvedValue([hold("2", "me")]);
    render(<WaitingChanges userId="me" />);
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(await screen.findByText("common.cancel"));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(api.cancelAdminHold).not.toHaveBeenCalled();
    api.cancelAdminHold.mockRejectedValueOnce(new Error("gone"));
    fireEvent.click(screen.getByText("common.cancel"));
    await waitFor(() => expect(api.cancelAdminHold).toHaveBeenCalledWith("2"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });
});

describe("AdminWaitMinutes", () => {
  const settings = (over = {}) => ({
    minutes: 0,
    forcedByEnv: false,
    envName: "TERMIX_ADMIN_HOLD_MINUTES",
    ...over,
  });

  it("saves a new wait", async () => {
    api.getAdminHoldSettings.mockResolvedValue(settings());
    api.setAdminHoldMinutes.mockResolvedValue({ minutes: 30 });
    render(<AdminWaitMinutes />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    fireEvent.change(input, { target: { value: "30" } });
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() =>
      expect(api.setAdminHoldMinutes).toHaveBeenCalledWith(30),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("keeps the old wait when turning it off has to wait too", async () => {
    api.getAdminHoldSettings.mockResolvedValue(settings({ minutes: 60 }));
    api.setAdminHoldMinutes.mockResolvedValue({
      held: true,
      holdId: "9",
      runsAt: "2026-12-21T12:00:00.000Z",
      minutes: 60,
    });
    render(<AdminWaitMinutes />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe("60"));
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    expect(input.value).toBe("60");
  });

  it("refuses a value out of range and one set by the server", async () => {
    api.getAdminHoldSettings.mockResolvedValue(settings());
    render(<AdminWaitMinutes />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    fireEvent.change(input, { target: { value: "-5" } });
    expect(
      (screen.getByText("common.save").closest("button") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    cleanup();
    api.getAdminHoldSettings.mockResolvedValue(
      settings({ minutes: 15, forcedByEnv: true }),
    );
    render(<AdminWaitMinutes />);
    expect(
      await screen.findByText("settings.security.adminWaitForced"),
    ).toBeTruthy();
    expect(screen.queryByText("common.save")).toBeNull();
  });
});
