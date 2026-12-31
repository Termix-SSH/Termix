import { describe, expect, it } from "vitest";
import { type Host, type HostFolder } from "@/types/ui-types";
import { withLiveHostStatus, withLiveStatus } from "@/sidebar/live-host-status";

const host = (id: number, extra: Partial<Host> = {}) =>
  ({ id: String(id), name: `h${id}`, online: false, ...extra }) as Host;

const statuses: Record<number, "online" | "offline"> = {
  1: "online",
  2: "offline",
};
const getStatus = (id: number) => statuses[id] ?? "unknown";

describe("withLiveStatus", () => {
  it("copies live statuses into nested folders", () => {
    const tree: HostFolder = {
      name: "root",
      children: [host(1), { name: "f", children: [host(2), host(3)] }],
    };
    const live = withLiveStatus(tree, getStatus);
    const [first, folder] = live.children as [Host, HostFolder];
    const [second, third] = folder.children as Host[];
    expect(first).toMatchObject({ status: "online", online: true });
    expect(second).toMatchObject({ status: "offline", online: false });
    expect(third).toMatchObject({ status: "unknown", online: false });
  });

  it("keeps a folder the same object until something under it changes", () => {
    const quiet: HostFolder = { name: "quiet", children: [host(2)] };
    const busy: HostFolder = { name: "busy", children: [host(1)] };
    const tree: HostFolder = { name: "root", children: [quiet, busy] };
    const before = withLiveStatus(tree, getStatus);
    expect(withLiveStatus(tree, getStatus)).toBe(before);
    const after = withLiveStatus(tree, (id) =>
      id === 1 ? "offline" : getStatus(id),
    );
    expect(after.children[0]).toBe(before.children[0]);
    expect(after.children[1]).not.toBe(before.children[1]);
  });

  it("gives a host with status checks off no status", () => {
    const [live] = withLiveHostStatus(
      [host(1, { statusCheckEnabled: false })],
      getStatus,
    );
    expect(live.status).toBeUndefined();
    expect(live.online).toBe(false);
  });

  it("copies a host whose saved status is dropped by checks being off", () => {
    const [live] = withLiveHostStatus(
      [host(1, { statusCheckEnabled: false, status: "unknown" })],
      getStatus,
    );
    expect(live).toMatchObject({ id: "1", online: false });
    expect(live.status).toBeUndefined();
  });

  it("keeps the same object when nothing changed", () => {
    const same = host(1, { status: "online", online: true });
    expect(withLiveHostStatus([same], getStatus)[0]).toBe(same);
  });

  it("gives back the same copies on the next status read", () => {
    const list = [host(1), host(2)];
    const first = withLiveHostStatus(list, getStatus);
    const again = withLiveHostStatus(list, getStatus);
    expect(again[0]).toBe(first[0]);
    expect(again[1]).toBe(first[1]);
    const flipped = withLiveHostStatus(list, (id) =>
      id === 1 ? "offline" : getStatus(id),
    );
    expect(flipped[0]).not.toBe(first[0]);
    expect(flipped[1]).toBe(first[1]);
  });

  it("puts live statuses on sub hosts, redoing only their branch", () => {
    const parent = host(2, { childHosts: [host(1)] });
    const list = [parent, host(3)];
    const live = withLiveHostStatus(list, getStatus);
    expect(live[0].childHosts?.[0]).toMatchObject({ status: "online" });
    expect(withLiveHostStatus(list, getStatus)[0]).toBe(live[0]);
    const after = withLiveHostStatus(list, (id) =>
      id === 1 ? "offline" : getStatus(id),
    );
    expect(after[0].childHosts?.[0]).toMatchObject({ status: "offline" });
    expect(after[0]).not.toBe(live[0]);
    expect(after[1]).toBe(live[1]);
  });
});
