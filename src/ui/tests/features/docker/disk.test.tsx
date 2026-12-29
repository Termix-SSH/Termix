import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  diskUsage: vi.fn(),
  pruneDisk: vi.fn(async () => ({ freed: "", removed: ["old"] })),
}));
const confirm = vi.hoisted(() =>
  vi.fn(async (_options: { description?: unknown }) => true),
);
vi.mock("@/features/docker/docker-api", () => ({ useDockerApi: () => api }));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: ({
    open,
    children,
  }: {
    open: boolean;
    children: React.ReactNode;
  }) => (open ? <div>{children}</div> : null),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));

import { CarefulHostContext } from "@/components/surface/careful-confirm";
import { setCarefulHosts } from "@/lib/careful-hosts";
import { DiskView } from "@/features/docker/disk/DiskView";
import { diskRows } from "@/features/docker/disk/disk-rows";

const usage = {
  images: [
    {
      id: "aaa",
      repository: "nginx",
      tag: "latest",
      size: 100,
      uniqueSize: 100,
      containers: 1,
      kept: false,
    },
    {
      id: "bbb",
      repository: "<none>",
      tag: "<none>",
      size: 50,
      uniqueSize: 40,
      containers: 0,
      kept: false,
    },
    {
      id: "ccc",
      repository: "termix-rollback/web",
      tag: "ddd",
      size: 60,
      uniqueSize: 60,
      containers: 0,
      kept: true,
    },
  ],
  containers: [
    {
      id: "c1",
      name: "stopped",
      image: "nginx",
      size: 5,
      status: "Exited",
      running: false,
    },
  ],
  volumes: [
    { name: "old", size: 10, links: 0, named: true },
    { name: "used", size: 20, links: 1, named: true },
  ],
  summary: {
    images: { size: 200, reclaimable: 40, count: 3 },
    containers: { size: 5, reclaimable: 5, count: 1 },
    volumes: { size: 30, reclaimable: 10, count: 2 },
    buildCache: null,
  },
};

beforeEach(() => {
  api.diskUsage.mockResolvedValue(usage);
  api.pruneDisk.mockClear();
});

describe("disk use", () => {
  it("counts what each prune would remove, never a kept image", () => {
    const rows = diskRows(usage);
    const by = Object.fromEntries(rows.map((row) => [row.kind, row]));
    expect(by["unused-images"]).toMatchObject({ unused: 1, frees: 40 });
    expect(by["dangling-images"]).toMatchObject({ unused: 1, frees: 40 });
    expect(by["named-volumes"]).toMatchObject({ unused: 1, frees: 10 });
    expect(by["build-cache"]).toBeUndefined();
    expect(
      diskRows({
        ...usage,
        summary: {
          ...usage.summary,
          buildCache: { size: 9, reclaimable: 9, count: 2 },
        },
      }).at(-1),
    ).toMatchObject({ kind: "build-cache", frees: 9 });
  });

  it("lists the named volumes before removing them", async () => {
    render(<DiskView sessionId="s1" nav={null} />);
    await screen.findByText("docker.disk.kind.named-volumes");
    const buttons = screen.getAllByRole("button", {
      name: "docker.disk.prune",
    });
    // Containers, dangling, unused, unnamed (none), named.
    expect((buttons[3] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(buttons[4]);
    await waitFor(() =>
      expect(api.pruneDisk).toHaveBeenCalledWith("s1", "named-volumes", [
        "old",
      ]),
    );
    const { description } = confirm.mock.calls.at(-1)![0];
    const shown = render(<>{description as React.ReactNode}</>);
    expect(shown.container.textContent).toBe("old");
  });

  it("asks once on a marked host, and says it is marked", async () => {
    setCarefulHosts([{ id: 1, name: "prod", careful: true }]);
    confirm.mockClear();
    render(
      <CarefulHostContext.Provider value={1}>
        <DiskView sessionId="s1" nav={null} />
      </CarefulHostContext.Provider>,
    );
    await screen.findByText("docker.disk.kind.containers");
    fireEvent.click(
      screen.getAllByRole("button", { name: "docker.disk.prune" })[0],
    );
    await waitFor(() => expect(api.pruneDisk).toHaveBeenCalled());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ warning: expect.any(String) }),
    );
    setCarefulHosts([]);
  });

  it("removes nothing without a yes", async () => {
    confirm.mockResolvedValueOnce(false);
    render(<DiskView sessionId="s1" nav={null} />);
    await screen.findByText("docker.disk.kind.containers");
    fireEvent.click(
      screen.getAllByRole("button", { name: "docker.disk.prune" })[0],
    );
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(api.pruneDisk).not.toHaveBeenCalled();
  });

  it("shows why it could not read", async () => {
    api.diskUsage.mockRejectedValue(new Error("no daemon"));
    render(<DiskView sessionId="s1" nav={null} />);
    expect(await screen.findByText("no daemon")).toBeTruthy();
  });
});
