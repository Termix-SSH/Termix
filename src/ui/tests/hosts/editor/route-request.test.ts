import { afterEach, describe, expect, it, vi } from "vitest";
import {
  peekManageRequest,
  requestManage,
  resetManageRequests,
} from "@/manage/manage-requests";
import { routeManageRequest } from "@/hosts/editor/route-request";
import type { Host } from "@/types/ui-types";

const web = { id: 7, name: "web" } as unknown as Host;

function deps() {
  return { hosts: [web], openHostTab: vi.fn(), openPage: vi.fn() };
}

afterEach(() => resetManageRequests());

describe("routeManageRequest", () => {
  it("does nothing with no request parked", () => {
    const d = deps();
    routeManageRequest(d);
    expect(d.openPage).not.toHaveBeenCalled();
    expect(d.openHostTab).not.toHaveBeenCalled();
  });

  it("opens Edit host in the host's own tab and takes the request", () => {
    const d = deps();
    requestManage({ kind: "host", hostId: "7" });
    routeManageRequest(d);
    expect(d.openHostTab).toHaveBeenCalledWith(web, "host-edit");
    expect(peekManageRequest()).toBeNull();
  });

  it("falls back to the hosts page for a host that is gone", () => {
    const d = deps();
    requestManage({ kind: "host", hostId: "99" });
    routeManageRequest(d);
    expect(d.openHostTab).not.toHaveBeenCalled();
    expect(d.openPage).toHaveBeenCalledWith("hosts");
  });

  it("leaves add, credential and defaults requests for their page", () => {
    const cases = [
      [{ kind: "host", hostId: null }, "add-host"],
      [{ kind: "credential", credentialId: null }, "credentials"],
      [{ kind: "credential-page", pageId: "vault.profiles" }, "credentials"],
      [{ kind: "defaults", level: "user" }, "host-defaults"],
      [{ kind: "browse", mode: "credentials" }, "credentials"],
      [{ kind: "browse", mode: "defaults" }, "host-defaults"],
    ] as const;
    for (const [request, page] of cases) {
      const d = deps();
      requestManage(request as never);
      routeManageRequest(d);
      expect(d.openPage).toHaveBeenCalledWith(page);
      expect(peekManageRequest()).toEqual(request);
      resetManageRequests();
    }
  });

  it("takes a browse hosts request, since the hosts page has nothing to claim", () => {
    const d = deps();
    requestManage({ kind: "browse", mode: "hosts" });
    routeManageRequest(d);
    expect(d.openPage).toHaveBeenCalledWith("hosts");
    expect(peekManageRequest()).toBeNull();
  });
});
