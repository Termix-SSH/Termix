import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrashItem } from "@/api/trash-api";

const m = vi.hoisted(() => ({
  mobile: false,
  has: vi.fn(),
  confirm: vi.fn(),
  list: vi.fn(),
  purge: vi.fn(),
  restore: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { count?: number }) =>
      opts?.count === undefined ? key : `${key}:${opts.count}`,
  }),
}));
vi.mock("@/api/trash-api", () => ({ getTrash: m.list, purgeTrash: m.purge }));
vi.mock("@/trash/delete-flow", () => ({ restoreItems: m.restore }));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/contexts/ui-preferences", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAreaPreferences: () => ({ emptyStateVerbosity: "guided" }),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.mobile }));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: m.has }),
}));

import { TrashPage } from "@/trash/TrashPage";

const item = (patch: Partial<TrashItem>): TrashItem => ({
  id: 1,
  kind: "host",
  name: "web",
  detail: "10.0.0.1",
  folder: null,
  deletedBy: null,
  deletedAt: "2026-12-20T10:00:00.000Z",
  expiresAt: "2027-01-19T10:00:00.000Z",
  ...patch,
});
const items = [
  item({ id: 2, kind: "folder", name: "Prod", detail: null, hosts: 3 }),
  item({ id: 1, folder: "Lab", deletedBy: "alice" }),
];

const open = async (area: "hosts" | "credentials" = "hosts") => {
  render(<TrashPage area={area} onBack={vi.fn()} />);
  await waitFor(() => expect(m.list).toHaveBeenCalled());
};
const pick = (index: number) =>
  fireEvent.click(
    screen.getAllByRole("checkbox", { name: "common.selectRowNamed" })[index],
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.mobile = false;
  m.has.mockReturnValue(true);
  m.confirm.mockResolvedValue(true);
  m.list.mockResolvedValue({ days: 30, items });
  m.purge.mockResolvedValue({ deleted: 1 });
  m.restore.mockResolvedValue(undefined);
});
afterEach(() => cleanup());

describe("the trash", () => {
  it("lists what was deleted, where it was and for how long", async () => {
    await open();
    expect(await screen.findByText("Prod")).toBeTruthy();
    expect(screen.getByText("manage.hostCount:3")).toBeTruthy();
    expect(screen.getByText("10.0.0.1")).toBeTruthy();
    expect(screen.getByText("Lab")).toBeTruthy();
    expect(screen.getByText("trash.deletedBy")).toBeTruthy();
    expect(screen.getByText("trash.about:30")).toBeTruthy();
  });

  it("restores the picked items and loads the list again", async () => {
    await open();
    await screen.findByText("Prod");
    pick(0);
    pick(1);
    fireEvent.click(screen.getByText("trash.restoreSelected:2"));
    await waitFor(() => expect(m.restore).toHaveBeenCalledTimes(1));
    // Oldest first in, so the newest one is restored first.
    expect(m.restore).toHaveBeenCalledWith("hosts", [1, 2]);
    await waitFor(() => expect(m.list).toHaveBeenCalledTimes(2));
  });

  it("deletes picked items for good after asking", async () => {
    await open("credentials");
    await screen.findByText("Prod");
    pick(1);
    m.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText("trash.purgeSelected:1"));
    await waitFor(() => expect(m.confirm).toHaveBeenCalledTimes(1));
    expect(m.purge).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("trash.purgeSelected:1"));
    await waitFor(() =>
      expect(m.purge).toHaveBeenCalledWith("credentials", [1]),
    );
    await waitFor(() =>
      expect(m.toast.success).toHaveBeenCalledWith("trash.purged:1"),
    );
  });

  it("empties the whole trash and says when that fails", async () => {
    m.purge.mockRejectedValue(new Error("no"));
    await open();
    fireEvent.click(await screen.findByText("trash.empty"));
    await waitFor(() =>
      expect(m.purge).toHaveBeenCalledWith("hosts", undefined),
    );
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith("trash.purgeFailed"),
    );
  });

  it("offers only what the person may do", async () => {
    m.has.mockImplementation((permission: string) =>
      permission.endsWith(".create"),
    );
    await open();
    await screen.findByText("Prod");
    expect(screen.queryByText("trash.empty")).toBeNull();
    pick(0);
    expect(screen.getByText("trash.restoreSelected:1")).toBeTruthy();
    expect(screen.queryByText("trash.purgeSelected:1")).toBeNull();
  });

  it("finds an item by its address", async () => {
    await open();
    await screen.findByText("Prod");
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "10.0" },
    });
    await waitFor(() => expect(screen.queryByText("Prod")).toBeNull());
    expect(screen.getByText("web")).toBeTruthy();
  });

  it("explains an empty trash, a trash that is off and a failed load", async () => {
    m.list.mockResolvedValue({ days: 30, items: [] });
    await open();
    expect(await screen.findByText("trash.none")).toBeTruthy();
    expect(screen.getByText("trash.noneHint.hosts:30")).toBeTruthy();
    cleanup();
    m.list.mockResolvedValue({ days: 0, items: [] });
    await open();
    expect((await screen.findAllByText("trash.off")).length).toBe(2);
    cleanup();
    m.list.mockRejectedValue(new Error("no"));
    await open();
    expect(await screen.findByText("trash.loadFailed")).toBeTruthy();
  });

  it("shows one column with the date on a phone", async () => {
    m.mobile = true;
    await open();
    expect((await screen.findAllByText("trash.keptUntil")).length).toBe(2);
    expect(screen.queryByText("10.0.0.1")).toBeNull();
  });
});
