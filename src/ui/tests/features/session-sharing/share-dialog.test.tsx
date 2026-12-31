import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveShare } from "@/types/session-sharing/api";

const m = vi.hoisted(() => ({
  create: vi.fn(),
  end: vi.fn(),
  users: vi.fn(),
  shares: vi.fn(),
  url: null as string | null,
  copy: vi.fn(),
  desktop: false,
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      [
        key.replace("features.session-sharing.", ""),
        ...Object.values(values ?? {}),
      ].join(" "),
    i18n: { language: "en" },
  }),
}));
vi.mock("@/features/session-sharing/sharing-api", () => ({
  createShare: m.create,
  endShare: m.end,
  listShareUsers: m.users,
  listShares: m.shares,
  getSharingSettings: async () => ({ enabled: true, url: m.url }),
  sharingOrigin: () => "local",
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: m.copy }));
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => m.desktop,
}));
vi.mock("@/api/linked-server", () => ({
  getLinkedServerUrl: async () => "https://linked.example/",
}));
vi.mock("sonner", () => ({ toast: { success: m.success, error: m.error } }));

import { SessionSharing } from "@/features/session-sharing/SessionSharing";
import {
  allowSharing,
  loadSharing,
  openShareDialog,
} from "@/features/session-sharing/sharing-store";

const target = { hostId: 1, sessionId: "s1", protocol: "ssh" };
const active = (over: Partial<ActiveShare> = {}): ActiveShare => ({
  id: "a",
  protocol: "ssh",
  sessionId: "s1",
  hostId: 1,
  shareType: "link",
  permissionLevel: "read-only",
  targetUserId: null,
  targetUsername: null,
  hasPassword: false,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  createdAt: "",
  watching: 2,
  viewers: ["10.0.0.5", "10.0.0.5"],
  ...over,
});

/** The dialog the way a session opens it. */
async function open(props: object = {}) {
  allowSharing(true);
  const view = render(
    <SessionSharing target={target} host={null} tabId="t1" {...props} />,
  );
  await act(() => loadSharing());
  act(() => openShareDialog("s1"));
  await screen.findByRole("dialog");
  return view;
}
async function pick(label: string, option: string | RegExp) {
  const box = screen.getByRole("combobox", { name: label });
  fireEvent.keyDown(box, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
const rows = () => [...document.querySelectorAll("[data-slot=list-row]")];
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  m.create.mockReset().mockResolvedValue({ shareId: "a", linkToken: "tok" });
  m.end.mockReset().mockResolvedValue(undefined);
  m.users.mockReset().mockResolvedValue([{ id: "u1", username: "anna" }]);
  m.shares.mockReset().mockResolvedValue([]);
  m.copy.mockReset().mockResolvedValue(true);
  m.success.mockReset();
  m.error.mockReset();
  m.url = null;
  m.desktop = false;
});
afterEach(() => {
  cleanup();
  allowSharing(false);
});

describe("the Share dialog", () => {
  it("makes a view only link for an hour unless told otherwise", async () => {
    await open();
    await press("dialog.create");
    expect(m.create).toHaveBeenCalledWith({
      hostId: 1,
      sessionId: "s1",
      protocol: "ssh",
      tabInstanceId: "t1",
      shareType: "link",
      permissionLevel: "read-only",
      expiryHours: 1,
    });
    const link = screen.getByRole<HTMLInputElement>("textbox", {
      name: "dialog.link",
    });
    expect(link.value).toBe(`${window.location.origin}/?view=shared&token=tok`);
    fireEvent.focus(link);
    await press("common.copy");
    expect(m.copy).toHaveBeenCalledWith(link.value);
    expect(m.success).toHaveBeenCalledWith("dialog.copied");
    m.copy.mockResolvedValue(false);
    await press("common.copy");
    expect(m.error).toHaveBeenCalledWith("dialog.copyFailed");
  });

  it("asks for a longer password before it makes the link", async () => {
    await open();
    const field = screen.getByPlaceholderText("dialog.optional");
    fireEvent.change(field, { target: { value: "abc" } });
    expect(screen.getByText("dialog.passwordShort 6")).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "dialog.create" })
        .disabled,
    ).toBe(true);
    fireEvent.change(field, { target: { value: "abcdef" } });
    await press("dialog.create");
    expect(m.create.mock.calls[0][0].password).toBe("abcdef");
    expect((field as HTMLInputElement).value).toBe("");
  });

  it("shares with a user, with control and for longer", async () => {
    m.create.mockResolvedValue({ shareId: "a" });
    await open();
    await pick("dialog.who", "anna");
    await pick("dialog.can", "level.read-write");
    await pick("dialog.for", "dialog.days 7");
    expect(screen.getByText("dialog.controlHint")).toBeTruthy();
    expect(screen.queryByPlaceholderText("dialog.optional")).toBeNull();
    await press("share");
    expect(m.create.mock.calls[0][0]).toMatchObject({
      shareType: "user",
      targetUserId: "u1",
      permissionLevel: "read-write",
      expiryHours: 168,
    });
    expect(m.success).toHaveBeenCalledWith("dialog.shared");
    expect(screen.queryByRole("textbox", { name: "dialog.link" })).toBeNull();
  });

  it("uses the public address, or the linked server on the desktop", async () => {
    m.url = "https://share.example/";
    await open();
    await press("dialog.create");
    expect(
      screen.getByDisplayValue("https://share.example/?view=shared&token=tok"),
    ).toBeTruthy();
    cleanup();
    allowSharing(false);
    m.url = null;
    m.desktop = true;
    await open();
    await press("dialog.create");
    expect(
      screen.getByDisplayValue("https://linked.example/?view=shared&token=tok"),
    ).toBeTruthy();
  });

  it("says when a share could not be made", async () => {
    m.create.mockRejectedValue(new Error("no"));
    m.users.mockRejectedValue(new Error("no"));
    await open();
    await press("dialog.create");
    expect(screen.getByText("dialog.failed")).toBeTruthy();
  });

  it("lists this session's shares, and ends them", async () => {
    m.shares.mockResolvedValue([
      active(),
      active({ id: "b", hasPassword: true, watching: 0 }),
      active({
        id: "c",
        shareType: "user",
        targetUsername: "anna",
        permissionLevel: "read-write",
        expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      }),
      active({ id: "d", shareType: "user" }),
      active({ id: "e", sessionId: "other", watching: 9 }),
    ]);
    await open();
    expect(rows()).toHaveLength(4);
    expect(screen.getByText("dialog.withPassword")).toBeTruthy();
    expect(screen.getByText("dialog.someone")).toBeTruthy();
    // The day only shows when it is not today.
    const [first, , third] = rows();
    expect(first.textContent).toMatch(/level\.read-only \| dialog\.until \d/);
    expect(third.textContent).toMatch(/dialog\.until [A-Z][a-z]{2} \d/);
    m.shares.mockResolvedValue([]);
    await press("dialog.end anna");
    expect(m.end).toHaveBeenCalledWith("c");
    await waitFor(() => expect(rows()).toHaveLength(0));
  });

  it("says when a share could not be ended", async () => {
    m.shares.mockResolvedValue([active()]);
    m.end.mockRejectedValue(new Error("no"));
    await open();
    await press("dialog.end dialog.link");
    expect(m.error).toHaveBeenCalledWith("dialog.endFailed");
  });
});

describe("a session's sharing mark", () => {
  it("says how many watch and opens the dialog", async () => {
    m.shares.mockResolvedValue([active(), active({ id: "b", watching: 1 })]);
    allowSharing(true);
    render(<SessionSharing target={target} host={null} />);
    await act(() => loadSharing());
    await press("watching 3");
    expect(await screen.findByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("leaves full screen, which would hide the dialog", async () => {
    const leaveFullscreen = vi.fn();
    await open({ barHidden: true, leaveFullscreen });
    expect(leaveFullscreen).toHaveBeenCalled();
  });

  it("is nothing for a session that can't be shared", async () => {
    allowSharing(true);
    const { container } = render(<SessionSharing target={null} host={null} />);
    await act(() => loadSharing());
    expect(container.innerHTML).toBe("");
  });
});
