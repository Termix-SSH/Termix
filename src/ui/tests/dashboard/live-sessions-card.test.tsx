import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const openTab = vi.fn();
const get = vi.fn();
let allowed = true;

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  usePermission: () => allowed,
  usePluginApi: () => api,
  useTabs: () => ({ openTab }),
  useHosts: () => ({ hosts: [{ id: "7", name: "Web box" }] }),
}));
const api = { get };

import { RemoteSessionsCard } from "@/features/remote-desktop/RemoteSessionsCard";

const card = () => render(<RemoteSessionsCard isVisible shell={{} as never} />);

beforeEach(() => {
  allowed = true;
  openTab.mockClear();
  get.mockReset();
});

describe("a live sessions card", () => {
  it("lists what is open and opens the host's tab on a click", async () => {
    get.mockResolvedValue({
      data: [{ id: "a", hostId: 7, hostName: "old name", protocol: "ard" }].map(
        (row) => ({ ...row, openedAt: 0 }),
      ),
    });
    card();
    fireEvent.click(await screen.findByText("Web box"));
    expect(get).toHaveBeenCalledWith("/live-sessions");
    expect(openTab).toHaveBeenCalledWith(expect.anything(), "ard");
  });

  it("says when the list can't be read", async () => {
    get.mockRejectedValue(new Error("down"));
    card();
    expect(await screen.findByText("dashboard.listLoadFailed")).toBeTruthy();
    expect(screen.queryByText("card.empty")).toBeNull();
  });

  it("asks nothing and shows nothing without the permission", () => {
    allowed = false;
    expect(card().container.innerHTML).toBe("");
    expect(get).not.toHaveBeenCalled();
  });
});
