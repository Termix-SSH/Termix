import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const { api, confirm, toastError } = vi.hoisted(() => ({
  toastError: vi.fn(),
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  confirm: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: toastError } }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  usePluginApi: () => api,
}));
vi.mock("@/api/plugin-transport", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createPluginApi: () => ({
    get: vi.fn(async () => {
      throw new Error("no icon");
    }),
  }),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));

import { ServiceLinksCard } from "@/features/homepage/ServiceLinksCard";

const Card = ServiceLinksCard as unknown as React.ComponentType<{
  isVisible: boolean;
}>;
const link = { id: 1, label: "Wiki", url: "https://wiki.example.com" };

beforeEach(() => {
  api.get.mockImplementation(async (path: string) =>
    path === "/service-links"
      ? { data: [link] }
      : { data: { ok: path === "/ping" } },
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const add = (label: string, url: string) => {
  fireEvent.click(
    screen.getByRole("button", { name: "dashboardTab.serviceLinksAddLink" }),
  );
  fireEvent.change(
    screen.getByLabelText("dashboardTab.serviceLinksLabelPlaceholder"),
    { target: { value: label } },
  );
  fireEvent.change(
    screen.getByLabelText("dashboardTab.serviceLinksUrlPlaceholder"),
    { target: { value: url } },
  );
  fireEvent.click(screen.getByText("dashboardTab.serviceLinksAdd"));
};

describe("ServiceLinksCard", () => {
  it("lists the links and checks each one", async () => {
    render(<Card isVisible />);
    expect(
      (await screen.findByText("Wiki")).closest("a")?.getAttribute("href"),
    ).toBe("https://wiki.example.com");
    expect(
      await screen.findByTitle("dashboardTab.serviceLinksCheck.up"),
    ).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith("/ping", {
      params: { url: link.url, ttl: 60 },
    });
  });

  it("adds a link, filling in http", async () => {
    api.post.mockResolvedValue({
      data: { id: 2, label: "New", url: "https://new.example.com" },
    });
    render(<Card isVisible />);
    await screen.findByText("Wiki");
    add(" New ", "new.example.com");
    expect(await screen.findByText("New")).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith("/service-links", {
      label: "New",
      url: "http://new.example.com",
    });
  });

  it("refuses a bad address and says when saving failed", async () => {
    render(<Card isVisible />);
    await screen.findByText("Wiki");
    add("Bad", "javascript:alert(1)");
    expect(screen.getByRole("alert").textContent).toBe(
      "dashboardTab.serviceLinksInvalidUrl",
    );
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("common.cancel"));
    api.post.mockRejectedValue(new Error("no"));
    add("Ok", "ok.example.com");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "dashboardTab.serviceLinksAddFailed",
    );
  });

  it("removes a link only after a yes", async () => {
    api.delete.mockResolvedValue({});
    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<Card isVisible />);
    await screen.findByText("Wiki");
    fireEvent.click(screen.getByLabelText("common.delete"));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("common.delete"));
    await waitFor(() => expect(screen.queryByText("Wiki")).toBeNull());
    expect(api.delete).toHaveBeenCalledWith("/service-links/1");
  });

  it("keeps a link that could not be removed, and says so", async () => {
    api.delete.mockRejectedValue(new Error("no"));
    confirm.mockResolvedValue(true);
    render(<Card isVisible />);
    await screen.findByText("Wiki");
    fireEvent.click(screen.getByLabelText("common.delete"));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "dashboardTab.serviceLinksDeleteFailed",
      ),
    );
    expect(screen.getByText("Wiki")).toBeTruthy();
  });
});

describe("when the links cannot be read", () => {
  it("says so instead of looking empty, and tries again", async () => {
    api.get.mockImplementation(async () => {
      throw new Error("offline");
    });
    render(<Card isVisible />);
    expect(
      await screen.findByText("dashboardTab.serviceLinksLoadFailed"),
    ).toBeTruthy();
    expect(screen.queryByText("dashboardTab.serviceLinksEmpty")).toBeNull();
    api.get.mockImplementation(async (path: string) =>
      path === "/service-links" ? { data: [link] } : { data: { ok: true } },
    );
    fireEvent.click(screen.getByRole("button", { name: "homepage.retry" }));
    expect(await screen.findByText("Wiki")).toBeTruthy();
  });
});
