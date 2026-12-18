import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  desktop: false,
  reload: vi.fn(),
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  confirm: vi.fn(async () => true),
  me: { userId: "u1", username: "alice" } as null | {
    userId: string;
    username: string;
  },
  toast: { error: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
const translation = vi.hoisted(() => ({
  t: (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join(",")}` : key,
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => translation,
  usePluginApi: () => mocks.api,
  useCurrentUser: () => mocks.me,
}));
vi.mock("@/features/sync/follow-active", () => ({
  isDesktop: () => mocks.desktop,
  reloadApp: mocks.reload,
}));
vi.mock("@/components/surface/surface-scope", () => ({
  useConfirm: () => mocks.confirm,
}));
vi.mock("@/components/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/components/list-row", () => ({
  ListRow: (p: {
    title: string;
    detail: string;
    end: ReactNode;
    onSelect?: () => void;
    actions?: { id: string; label: string; onSelect: () => void }[];
  }) => (
    <div>
      <button aria-label={`row ${p.title}`} onClick={p.onSelect}>
        {p.title} {p.detail}
      </button>
      {p.end}
      {p.actions?.map((a) => (
        <button key={a.id} onClick={a.onSelect}>
          {a.label}
        </button>
      ))}
    </div>
  ),
}));

import { AccountSwitcher } from "@/features/sync/AccountSwitcher";

const fail = (error: string) =>
  Object.assign(new Error("plain"), { response: { data: { error } } });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.desktop = false;
  mocks.me = { userId: "u1", username: "alice" };
});
afterEach(cleanup);

describe("account switcher on the web", () => {
  it("shows the signed in user before the list loads, then switches", async () => {
    mocks.api.get.mockResolvedValue({
      data: {
        ring: false,
        accounts: [
          { userId: "u1", username: "alice", current: true },
          { userId: "u2", username: "bob", current: false },
        ],
      },
    });
    mocks.api.post.mockResolvedValue({ data: {} });
    render(<AccountSwitcher />);
    expect(screen.getByLabelText("row alice")).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText("row bob")).toBeTruthy());
    fireEvent.click(screen.getByLabelText("row bob"));
    await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
    expect(mocks.api.post).toHaveBeenCalledWith("/web/accounts/switch", {
      userId: "u2",
    });
    fireEvent.click(screen.getByText("accounts.addAccount"));
    await waitFor(() =>
      expect(mocks.api.post).toHaveBeenCalledWith("/web/accounts/begin"),
    );
    mocks.api.delete.mockRejectedValueOnce(fail("not allowed"));
    fireEvent.click(screen.getByText("accounts.removeLabel:bob"));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("not allowed"),
    );
    mocks.api.delete.mockResolvedValueOnce({});
    fireEvent.click(screen.getByText("accounts.removeLabel:bob"));
    await waitFor(() =>
      expect(mocks.api.delete).toHaveBeenCalledWith("/web/accounts/u2"),
    );
  });

  it("attaches a newly signed in account and reports failures", async () => {
    mocks.api.get
      .mockResolvedValueOnce({
        data: {
          ring: true,
          accounts: [{ userId: "u2", username: "bob", current: false }],
        },
      })
      .mockResolvedValue({
        data: {
          ring: true,
          accounts: [
            { userId: "u1", username: "alice", current: true },
            { userId: "u2", username: "bob", current: false },
          ],
        },
      });
    mocks.api.post.mockResolvedValueOnce({});
    render(<AccountSwitcher />);
    await waitFor(() =>
      expect(mocks.api.post).toHaveBeenCalledWith("/web/accounts/attach"),
    );
    await waitFor(() => expect(screen.getByLabelText("row bob")).toBeTruthy());
    mocks.api.post.mockRejectedValueOnce(new Error("gone"));
    fireEvent.click(screen.getByLabelText("row bob"));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("gone"));
    mocks.api.post.mockRejectedValueOnce("odd");
    fireEvent.click(screen.getByText("accounts.addAccount"));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("odd"));
  });

  it("keeps an empty list when loading fails and nobody is signed in", async () => {
    mocks.me = null;
    mocks.api.get.mockRejectedValue(new Error("down"));
    render(<AccountSwitcher />);
    await waitFor(() => expect(mocks.api.get).toHaveBeenCalled());
    expect(screen.queryByLabelText("row alice")).toBeNull();
  });
});

describe("account switcher on the desktop", () => {
  const accounts = [
    { id: "local", linked: false, active: true, status: null, username: "me" },
    {
      id: "a",
      linked: true,
      active: false,
      status: "idle",
      username: "bob",
      serverName: "Home",
      serverUrl: "https://home",
    },
    {
      id: "b",
      linked: true,
      active: false,
      status: "syncing",
      username: "carol",
      serverUrl: "https://work",
    },
    { id: "c", linked: true, active: false, status: "error", username: "dan" },
  ];

  beforeEach(() => {
    mocks.desktop = true;
  });

  it("hides itself with no accounts", async () => {
    mocks.api.get.mockRejectedValue(new Error("no"));
    const { container } = render(<AccountSwitcher />);
    await waitFor(() => expect(mocks.api.get).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("switches, adds and removes linked servers", async () => {
    mocks.api.get.mockResolvedValue({ data: { accounts } });
    render(<AccountSwitcher />);
    await waitFor(() => expect(screen.getByLabelText("row Home")).toBeTruthy());
    expect(screen.getByText(/accounts\.thisDevice/)).toBeTruthy();
    expect(screen.getByText(/carol \| https:\/\/work/)).toBeTruthy();
    expect(screen.getByText(/dan \|/)).toBeTruthy();

    mocks.api.post.mockResolvedValueOnce({ data: { token: "t1" } });
    fireEvent.click(screen.getByLabelText("row Home"));
    await waitFor(() => expect(mocks.reload).toHaveBeenCalledWith("t1"));

    mocks.api.post
      .mockResolvedValueOnce({ data: { id: "new" } })
      .mockRejectedValueOnce(fail("link failed"));
    fireEvent.click(screen.getByText("accounts.addServer"));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("link failed"),
    );
    mocks.api.post.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByText("accounts.addServer"));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("offline"),
    );

    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText("accounts.removeLabel:Home"));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect(mocks.api.delete).not.toHaveBeenCalled();
    mocks.api.delete.mockResolvedValueOnce({});
    fireEvent.click(screen.getByText("accounts.removeLabel:Home"));
    await waitFor(() =>
      expect(mocks.api.delete).toHaveBeenCalledWith("/accounts/a"),
    );
    mocks.api.delete.mockRejectedValueOnce(new Error("busy"));
    fireEvent.click(screen.getByText("accounts.removeLabel:Home"));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("busy"));
  });
});
