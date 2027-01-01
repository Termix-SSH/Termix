import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const app = vi.hoisted(() => ({
  client: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  phone: false,
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  usePluginApi: () => app.client,
  useHosts: () => ({ hosts: [], loaded: true }),
  useTabs: () => ({}),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => app.phone }));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));

import { HistoryView } from "@/features/alerts/HistoryView";
import type { AlertsStore } from "@/features/alerts/store";

const store = {
  version: () => 0,
  unread: () => 0,
  subscribe: () => () => {},
  onRead: () => () => {},
  onRemoved: () => () => {},
  setUnread: () => {},
  markedRead: () => {},
} as unknown as AlertsStore;

const alert = (id: number) => ({
  id,
  title: `Alert ${id}`,
  body: "",
  severity: "info",
  source: "core",
  createdAt: "2027-01-13T14:00:00Z",
  readAt: "2027-01-13T14:00:00Z",
});

/** 60 alerts served 50 at a time. */
const serve = async (url: string) => {
  if (url.startsWith("/categories")) return { data: [] };
  const before = Number(new URL(url, "http://x").searchParams.get("before"));
  const top = before ? before - 1 : 60;
  const items = Array.from({ length: Math.min(50, top) }, (_, index) =>
    alert(top - index),
  );
  return { data: { items, unread: 0 } };
};

beforeEach(() => {
  app.client.get.mockReset().mockImplementation(serve);
  app.client.delete.mockReset().mockResolvedValue({ data: { removed: 1 } });
});
afterEach(cleanup);

describe("HistoryView", () => {
  it("says where and when under the title on a phone", async () => {
    app.phone = true;
    render(<HistoryView store={store} tabs={null} />);
    const row = (await screen.findByText("Alert 60")).closest("tr")!;
    app.phone = false;
    expect(screen.queryByText("history.time")).toBeNull();
    expect(row.textContent).toMatch(/Alert 60.+ \| .+/);
  });

  it("can load older alerts while searching", async () => {
    render(<HistoryView store={store} tabs={null} />);
    await screen.findByText("Alert 60");
    fireEvent.change(screen.getByPlaceholderText("inbox.search"), {
      target: { value: "Alert 7" },
    });
    await waitFor(() =>
      expect(screen.queryByText("Alert 60")).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("Alert 7")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "inbox.loadMore" }));
    expect(await screen.findByText("Alert 7")).toBeInTheDocument();
  });

  it("says why alerts did not load and tries again", async () => {
    app.client.get.mockImplementation(async (url: string) => {
      if (url.startsWith("/categories")) return { data: [] };
      throw new Error("offline");
    });
    render(<HistoryView store={store} tabs={null} />);
    expect(await screen.findByText("offline")).toBeInTheDocument();
    app.client.get.mockImplementation(serve);
    fireEvent.click(screen.getByRole("button", { name: "actions.retry" }));
    expect(await screen.findByText("Alert 60")).toBeInTheDocument();
  });
});
