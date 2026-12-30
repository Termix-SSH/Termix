import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const api = vi.hoisted(() => ({
  listImages: vi.fn(async () => [
    {
      id: "1111111111aa",
      repository: "nginx",
      tag: "latest",
      size: "187MB",
      created: "2 weeks ago",
      inUse: true,
    },
    {
      id: "2222222222bb",
      repository: "redis",
      tag: "7",
      size: "40MB",
      created: "3 days ago",
      inUse: false,
    },
  ]),
  listVolumes: vi.fn(async () => []),
  listNetworks: vi.fn(async () => [
    { id: "aa", name: "bridge", driver: "bridge", builtIn: true },
    { id: "bb", name: "app", driver: "bridge", builtIn: false },
  ]),
  inspectResource: vi.fn(async () => ({ Name: "x" })),
  resourceAction: vi.fn(async () => ({ success: true, message: "ok" })),
}));
vi.mock("@/features/docker/docker-api", () => ({
  useDockerApi: () => api,
}));
const confirm = vi.hoisted(() =>
  vi.fn(async (_options: { description?: unknown }) => false),
);
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));

import { CanChangeContext } from "@/features/docker/can-change";
import { ResourcesView } from "@/features/docker/resources/ResourcesView";
import { prunable } from "@/features/docker/resources/resource-rows";

// Radix scrolls the open select to its item; jsdom has no scrolling.
Element.prototype.scrollIntoView ??= () => {};

describe("ResourcesView", () => {
  it("lists images and filters to unused ones", async () => {
    render(<ResourcesView sessionId="s1" section="images" nav={null} />);
    await waitFor(() => expect(screen.getByText("nginx")).toBeTruthy());
    expect(screen.getByText("redis")).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText("docker.resources.usage"), {
      key: "Enter",
    });
    fireEvent.click(
      await screen.findByRole("option", { name: "docker.resources.unused" }),
    );
    await waitFor(() => expect(screen.queryByText("nginx")).toBeNull());
    expect(screen.getByText("redis")).toBeTruthy();
  });

  it("offers no remove button on the runtime's own networks", async () => {
    render(<ResourcesView sessionId="s1" section="networks" nav={null} />);
    await waitFor(() => expect(screen.getByText("app")).toBeTruthy());
    const menuOf = async (name: string) => {
      const row = screen.getAllByText(name)[0].closest("tr") as HTMLElement;
      fireEvent.keyDown(
        within(row).getByLabelText(/moreActions|More actions/),
        {
          key: "Enter",
        },
      );
      return screen.findByRole("menu");
    };
    let menu = await menuOf("app");
    expect(within(menu).queryByText("common.remove")).toBeTruthy();
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    menu = await menuOf("bridge");
    expect(within(menu).queryByText("common.remove")).toBeNull();
  });

  it("pulls an image from the form", async () => {
    render(<ResourcesView sessionId="s1" section="images" nav={null} />);
    await waitFor(() => expect(screen.getByText("nginx")).toBeTruthy());
    fireEvent.click(screen.getAllByText("docker.resources.image.add")[0]);
    fireEvent.change(screen.getByPlaceholderText("nginx:latest"), {
      target: { value: "alpine:3.20" },
    });
    fireEvent.click(screen.getByText("docker.resources.image.save"));
    await waitFor(() =>
      expect(api.resourceAction).toHaveBeenCalledWith("s1", "pull-image", {
        image: "alpine:3.20",
      }),
    );
    await waitFor(() =>
      expect(window.history.state?.termixSubPage).toBeUndefined(),
    );
  });
});

describe("what a prune says before it removes", () => {
  it("names the unused networks and leaves the runtime's own", async () => {
    confirm.mockClear();
    api.listNetworks.mockResolvedValueOnce([
      { id: "aa", name: "bridge", driver: "bridge", builtIn: true },
      { id: "bb", name: "app", driver: "bridge", builtIn: false, inUse: true },
      { id: "cc", name: "old", driver: "bridge", builtIn: false, inUse: false },
    ] as never);
    render(<ResourcesView sessionId="s1" section="networks" nav={null} />);
    await screen.findByText("old");
    fireEvent.click(screen.getByText("docker.resources.prune"));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    const shown = render(
      <>{confirm.mock.calls[0][0].description as React.ReactNode}</>,
    );
    expect(shown.container.textContent).toBe("old");
  });

  it("names unused images and skips one kept for going back", () => {
    const image = (id: string, repository: string, inUse: boolean) => ({
      id,
      repository,
      tag: "1",
      size: "1MB",
      created: "",
      inUse,
    });
    expect(
      prunable("images", {
        images: [
          image("a", "nginx", true),
          image("b", "redis", false),
          image("c", "web", false),
          image("c", "termix-rollback/web", false),
        ],
        volumes: [],
        networks: [],
      }),
    ).toEqual(["redis:1"]);
  });

  it("offers no add, prune or remove to someone who may only look", async () => {
    render(
      <CanChangeContext.Provider value={false}>
        <ResourcesView sessionId="s1" section="images" nav={null} />
      </CanChangeContext.Provider>,
    );
    await screen.findByText("redis");
    expect(screen.queryByText("docker.resources.prune")).toBeNull();
    expect(screen.queryByText("docker.resources.image.add")).toBeNull();
  });
});
