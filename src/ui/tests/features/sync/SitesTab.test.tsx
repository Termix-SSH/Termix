import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { api, confirm, toast } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  confirm: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
  usePluginApi: () => api,
}));
vi.mock("@/components/surface/surface-scope", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useConfirm: () => confirm,
}));

const { SurfaceScope } = await import("@/components/surface/surface-scope");
const { SitesSetting } = await import("@/features/sync/SitesTab");

const site = {
  id: 4,
  name: "Office",
  baseUrl: "https://office",
  shareRoles: [1],
  status: "ok",
  lastError: null,
  lastSeenAt: null,
  hostCount: 3,
};
let sites: unknown[];

beforeEach(() => {
  sites = [site];
  api.get.mockImplementation(async (path: string) => {
    if (path === "/sites") return { data: { sites } };
    if (path === "/roles") {
      return {
        data: {
          roles: [
            { id: 1, name: "admin" },
            { id: 2, name: "ops", displayName: "Operators" },
          ],
        },
      };
    }
    return {
      data: {
        sites: sites.length,
        reachable: 1,
        unreachable: 0,
        hosts: 3,
        online: 2,
        offline: 1,
      },
    };
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function open() {
  const Setting = SitesSetting as unknown as React.ComponentType;
  render(
    <SurfaceScope kind="tab">
      <Setting />
    </SurfaceScope>,
  );
}
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("SitesSetting", () => {
  it("adds a site once it has a name, address and key", async () => {
    sites = [];
    api.post.mockResolvedValue({ data: { site } });
    open();
    expect(await screen.findByText("sites.emptyTitle")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "sites.add" }));
    const save = () => {
      const buttons = screen.getAllByRole("button", { name: "sites.add" });
      return buttons[buttons.length - 1] as HTMLButtonElement;
    };
    type("sites.name", "Office");
    expect(save().disabled).toBe(true);
    type("sites.address", "https://office");
    type("sites.apiKey", "abc");
    fireEvent.click(await screen.findByLabelText("Operators"));
    fireEvent.click(save());
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/sites", {
        name: "Office",
        baseUrl: "https://office",
        apiKey: "abc",
        shareRoles: [2],
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("sites.added"),
    );
  });

  it("edits a site without asking for its key again", async () => {
    api.put.mockResolvedValue({
      data: { site: { ...site, status: "error", lastError: "refused" } },
    });
    open();
    fireEvent.click(await screen.findByText("sites.edit"));
    expect(screen.queryByLabelText("sites.address")).toBeNull();
    fireEvent.click(await screen.findByLabelText("admin"));
    type("sites.name", "HQ");
    fireEvent.click(screen.getByText("sites.save"));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith("/sites/4", {
        name: "HQ",
        baseUrl: "https://office",
        apiKey: "",
        shareRoles: [],
      }),
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("refused"));
  });

  it("checks a site again and removes it after a yes", async () => {
    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    api.post.mockResolvedValue({});
    api.delete.mockResolvedValue({});
    open();
    fireEvent.click(await screen.findByText("sites.refresh"));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/sites/4/refresh"),
    );
    fireEvent.click(screen.getByText("sites.remove"));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("sites.remove"));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/sites/4"));
  });

  it("shows the error of a site that can't be reached", async () => {
    sites = [{ ...site, status: "error", lastError: "refused" }];
    api.post.mockRejectedValue(new Error("no"));
    open();
    expect(await screen.findByText("https://office | refused")).toBeTruthy();
    fireEvent.click(screen.getByText("sites.refresh"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });
});
