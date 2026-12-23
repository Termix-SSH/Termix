import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));

import { toast } from "sonner";
import { resetConnectRequests } from "@/lib/connect-requests";
import { useHostLinks } from "@/shell/controller/use-host-links";
import { resetDeepLinks } from "@/lib/deep-links";
import { takePendingManageRequest } from "@/manage/manage-requests";

afterEach(() => {
  resetDeepLinks();
  resetConnectRequests();
  vi.clearAllMocks();
  delete (window as { electronAPI?: unknown }).electronAPI;
});

function setup(earlier: object[]) {
  (window as { electronAPI?: unknown }).electronAPI = {
    onDeepLink: async () => earlier,
  };
  const connectHost = vi.fn();
  const askToConnect = vi.fn();
  const confirm = vi.fn(async () => true);
  renderHook(() =>
    useHostLinks({
      hostsRef: { current: [{ id: 5, name: "web" }] },
      ready: true,
      connectHost,
      confirmRef: { current: confirm },
      askToConnect,
    }),
  );
  return { connectHost, confirm, askToConnect };
}

describe("useHostLinks", () => {
  it("opens a --host shortcut without asking", async () => {
    const { connectHost, confirm } = setup([
      { url: "termix://host/5", source: "command-line" },
    ]);
    await waitFor(() => expect(connectHost).toHaveBeenCalledTimes(1));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks before a link from anywhere else, and skips unknown hosts", async () => {
    const { connectHost, confirm } = setup([
      { url: "termix://host/9", source: "os-scheme" },
      { url: "termix://host/5", source: "os-scheme" },
    ]);
    await waitFor(() => expect(connectHost).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("shows the question for an ssh link and connects to nothing", async () => {
    const { connectHost, confirm, askToConnect } = setup([
      { connect: { protocol: "ssh", from: "link", host: "box.lan" } },
    ]);
    await waitFor(() => expect(askToConnect).toHaveBeenCalledOnce());
    expect(connectHost).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("says why a link or file did not open", async () => {
    const { askToConnect } = setup([
      { off: "vnc" },
      { refused: "file" },
      { refused: "link" },
    ]);
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(toast).toHaveBeenCalledExactlyOnceWith("hosts.openedLink.off");
    expect(toast.error).toHaveBeenCalledWith("hosts.openedLink.badFile");
    expect(toast.error).toHaveBeenCalledWith("hosts.openedLink.badLink");
    expect(askToConnect).not.toHaveBeenCalled();
  });

  it("fills the add host form from a link once tabs are back", async () => {
    sessionStorage.setItem(
      "termix.addHostLink",
      "#add-host&v=1&address=box.lan",
    );
    const connectHost = vi.fn();
    const { rerender } = renderHook(
      ({ ready }) =>
        useHostLinks({
          hostsRef: { current: [] },
          ready,
          connectHost,
          confirmRef: { current: null },
          askToConnect: vi.fn(),
        }),
      { initialProps: { ready: false } },
    );
    expect(takePendingManageRequest()).toBeNull();
    rerender({ ready: true });
    expect(takePendingManageRequest()).toMatchObject({
      kind: "host",
      draft: { ip: "box.lan" },
    });
    expect(connectHost).not.toHaveBeenCalled();
  });
});
