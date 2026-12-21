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

import { ResourcesView } from "@/features/docker/resources/ResourcesView";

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
