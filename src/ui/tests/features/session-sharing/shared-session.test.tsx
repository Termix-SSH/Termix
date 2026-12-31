import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TabProps } from "@/app-api";
import type { SharedViewerProps } from "@/types/session-sharing/viewer";

type Viewer = SharedViewerProps & { id: string; protocol: string };
const m = vi.hoisted(() => ({
  open: vi.fn(),
  incoming: vi.fn(),
  viewer: null as unknown,
  allowed: true,
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string) => key.replace("features.session-sharing.", ""),
  }),
}));
vi.mock("@/features/session-sharing/sharing-api", () => ({
  openShare: m.open,
  listIncoming: m.incoming,
  sharingOrigin: () => "local",
}));
vi.mock("@/features/session-sharing/sharing-store", () => ({
  useSharing: () => ({ allowed: m.allowed }),
}));
vi.mock("@/plugin-host/component-registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PluginComponent: (props: unknown) => {
    m.viewer = props;
    return <div data-testid="viewer" />;
  },
}));

import {
  SharedPage,
  SharedTab,
} from "@/features/session-sharing/SharedSession";
import { SharedWithYou } from "@/features/session-sharing/SharedWithYou";

const viewer = () => m.viewer as Viewer;
const ready = (over: object = {}) => ({
  kind: "ready",
  share: {
    protocol: "ssh",
    permissionLevel: "read-only",
    token: "one-time",
    ...over,
  },
});
const page = async (query = "view=shared&token=tok") => {
  render(<SharedPage view="shared" params={new URLSearchParams(query)} />);
  await act(async () => {});
};

beforeEach(() => {
  m.open.mockReset().mockResolvedValue(ready());
  m.incoming.mockReset().mockResolvedValue([]);
  m.viewer = null;
  m.allowed = true;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the guest page", () => {
  it("draws the session with its one time token and says view only", async () => {
    await page();
    expect(m.open).toHaveBeenCalledWith({ link: "tok" }, undefined);
    expect(viewer()).toMatchObject({
      id: "ssh-terminal.shared",
      token: "one-time",
      control: false,
      origin: "local",
    });
    expect(screen.queryByText("level.read-only")).toBeNull();
    act(() => viewer().onReady());
    expect(screen.getByText("level.read-only")).toBeTruthy();
    act(() => viewer().onRecording({ active: true, required: false }));
    expect(screen.getAllByRole("status").length).toBeGreaterThan(1);
  });

  it("gives control only when the share does", async () => {
    m.open.mockResolvedValue(
      ready({ protocol: "rdp", permissionLevel: "read-write" }),
    );
    await page();
    act(() => viewer().onReady());
    expect(viewer()).toMatchObject({
      id: "remote-desktop.shared",
      protocol: "rdp",
      control: true,
    });
    expect(screen.queryByText("level.read-only")).toBeNull();
  });

  it("asks for the password, again when it is wrong", async () => {
    m.open.mockResolvedValue({ kind: "password", wrong: false });
    await page();
    const type = (value: string) =>
      fireEvent.change(document.querySelector("input")!, { target: { value } });
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "guest.join" })
        .disabled,
    ).toBe(true);
    m.open.mockResolvedValue({ kind: "password", wrong: true });
    type("nope");
    await act(async () => {
      fireEvent.submit(document.querySelector("form")!);
    });
    expect(m.open).toHaveBeenLastCalledWith({ link: "tok" }, "nope");
    expect(screen.getByText("guest.passwordWrong")).toBeTruthy();
    m.open.mockResolvedValue(ready());
    type("right");
    await act(async () => {
      fireEvent.submit(document.querySelector("form")!);
    });
    expect(screen.getByTestId("viewer")).toBeTruthy();
  });

  it("says a dead link is over and offers no retry", async () => {
    m.open.mockResolvedValue({ kind: "gone" });
    await page("view=shared");
    expect(m.open).toHaveBeenCalledWith({ link: "" }, undefined);
    expect(screen.getAllByText("guest.gone").length).toBeGreaterThan(0);
    expect(screen.getByText("guest.goneHint")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("can try again when it was busy or failed", async () => {
    m.open.mockResolvedValue({ kind: "busy" });
    await page();
    expect(screen.getAllByText("guest.busy").length).toBeGreaterThan(0);
    cleanup();
    m.open.mockResolvedValue({ kind: "failed" });
    await page();
    m.open.mockResolvedValue(ready());
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button")[0]);
    });
    expect(screen.getByTestId("viewer")).toBeTruthy();
  });

  it("comes back on its own after a drop, or says it ended", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await page();
    act(() => viewer().onReady());
    vi.setSystemTime(Date.now() + 60_000);
    m.open.mockResolvedValue(ready({ token: "second" }));
    await act(async () => viewer().onClosed());
    expect(viewer().token).toBe("second");
    vi.setSystemTime(Date.now() + 60_000);
    m.open.mockResolvedValue({ kind: "gone" });
    await act(async () => viewer().onClosed());
    expect(screen.getAllByText("guest.gone").length).toBeGreaterThan(0);
  });

  it("does not loop on a session that drops right away", async () => {
    await page();
    await act(async () => viewer().onClosed("why"));
    expect(screen.queryByTestId("viewer")).toBeNull();
    expect(m.open).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain("guest.lost");
    cleanup();
    m.open.mockResolvedValue(ready());
    await page();
    m.open.mockResolvedValue({ kind: "gone" });
    await act(async () => viewer().onClosed());
    expect(screen.getAllByText("guest.gone").length).toBeGreaterThan(0);
  });
});

describe("sessions shared with an account", () => {
  it("open by share id in their own tab", async () => {
    m.open.mockResolvedValue({ kind: "gone" });
    render(
      <SharedTab
        {...({
          tab: { id: "t1", data: { shareId: "s1" } },
          isVisible: false,
        } as unknown as TabProps)}
      />,
    );
    await act(async () => {});
    expect(m.open).toHaveBeenCalledWith({ shareId: "s1" }, undefined);
    expect(screen.getByText("guest.endedHint")).toBeTruthy();
  });

  it("are listed on the Hosts page while there are any", async () => {
    const share = {
      shareId: "s1",
      hostName: "web-01",
      sharedByUsername: "anna",
      permissionLevel: "read-only",
    };
    m.incoming.mockResolvedValue([share]);
    const onOpen = vi.fn();
    const { container } = render(<SharedWithYou onOpen={onOpen} />);
    expect(container.innerHTML).toBe("");
    await screen.findByText("web-01");
    fireEvent.click(screen.getByRole("button", { name: "open" }));
    expect(onOpen).toHaveBeenCalledWith(share);
  });

  it("are not asked for without the permission", async () => {
    m.allowed = false;
    const { container, rerender } = render(<SharedWithYou onOpen={vi.fn()} />);
    expect(m.incoming).not.toHaveBeenCalled();
    m.allowed = true;
    m.incoming.mockRejectedValue(new Error("down"));
    rerender(<SharedWithYou onOpen={vi.fn()} />);
    await waitFor(() => expect(m.incoming).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });
});
