import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { useHostLinks } from "@/shell/controller/use-host-links";
import { resetDeepLinks } from "@/lib/deep-links";
import { takePendingManageRequest } from "@/manage/manage-requests";

afterEach(() => {
  resetDeepLinks();
  delete (window as { electronAPI?: unknown }).electronAPI;
});

function setup(earlier: Array<{ url: string; source: string }>) {
  (window as { electronAPI?: unknown }).electronAPI = {
    onDeepLink: async () => earlier,
  };
  const connectHost = vi.fn();
  const confirm = vi.fn(async () => true);
  renderHook(() =>
    useHostLinks({
      hostsRef: { current: [{ id: 5, name: "web" }] },
      ready: true,
      connectHost,
      confirmRef: { current: confirm },
    }),
  );
  return { connectHost, confirm };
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
