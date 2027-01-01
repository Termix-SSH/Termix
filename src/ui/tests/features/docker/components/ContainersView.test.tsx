import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  containerAction: vi.fn(async () => ({})),
  allStats: vi.fn(async () => ({})),
}));
vi.mock("@/features/docker/docker-api", () => ({
  useDockerApi: () => api,
}));
const confirm = vi.hoisted(() => vi.fn(async (_options: unknown) => false));
vi.mock("@/components/surface/surface-hooks", async (original) => ({
  ...(await original<object>()),
  useConfirm: () => confirm,
}));

import { ContainersView } from "@/features/docker/containers/ContainersView";
import { CanChangeContext } from "@/features/docker/can-change";
import { DockerVisibleContext } from "@/features/docker/use-docker-polling";
import type { DockerContainer } from "@/features/docker/types";
import type { Rollbacks } from "@/features/docker/use-rollbacks";

const rollbacks: Rollbacks = {
  of: () => undefined,
  busy: null,
  reload: () => {},
  restore: vi.fn(async () => {}),
  forget: async () => {},
};

const make = (name: string, state: string) =>
  ({
    id: `${name}-id`,
    name: `/${name}`,
    image: `${name}:latest`,
    state,
    status: "",
    ports: "0.0.0.0:8080->80/tcp",
    created: "",
  }) as unknown as DockerContainer;

const containers = [make("web", "running"), make("db", "exited")];

function view(onOpen = vi.fn(), onRefresh = vi.fn()) {
  return render(
    <ContainersView
      nav={null}
      sessionId="s1"
      containers={containers}
      loaded
      onRefresh={onRefresh}
      onOpen={onOpen}
      rollbacks={rollbacks}
    />,
  );
}

describe("ContainersView", () => {
  // The app's Normal size; jsdom starts at 16px.
  beforeEach(() => {
    document.documentElement.style.fontSize = "14px";
  });

  it("asks the host for numbers only while its tab is in front", async () => {
    api.allStats.mockClear();
    const page = (front: boolean) => (
      <DockerVisibleContext.Provider value={front}>
        <ContainersView
          nav={null}
          sessionId="s1"
          containers={containers}
          loaded
          onRefresh={vi.fn()}
          onOpen={vi.fn()}
          rollbacks={rollbacks}
        />
      </DockerVisibleContext.Provider>
    );
    const { rerender, unmount } = render(page(false));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.allStats).not.toHaveBeenCalled();
    rerender(page(true));
    await waitFor(() => expect(api.allStats).toHaveBeenCalledTimes(1));
    unmount();
  });

  it("shows one row per container and filters by search", () => {
    view();
    expect(screen.getByText("web")).toBeTruthy();
    expect(screen.getByText("db")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("docker.searchPlaceholder"), {
      target: { value: "db" },
    });
    expect(screen.queryByText("web")).toBeNull();
    expect(screen.getByText("db")).toBeTruthy();
  });

  it("warns before stopping the container Termix runs in", async () => {
    api.containerAction.mockClear();
    render(
      <ContainersView
        nav={null}
        sessionId="s1"
        containers={[{ ...make("termix", "running"), self: true }]}
        loaded
        onRefresh={vi.fn()}
        onOpen={vi.fn()}
        rollbacks={rollbacks}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "docker.stop" }));
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({ description: "docker.self.container" }),
      ),
    );
    expect(api.containerAction).not.toHaveBeenCalled();
  });

  it("stops a running container from its row", async () => {
    const onRefresh = vi.fn();
    view(vi.fn(), onRefresh);
    fireEvent.click(screen.getByLabelText("docker.stop"));
    await waitFor(() =>
      expect(api.containerAction).toHaveBeenCalledWith("s1", "web-id", "stop"),
    );
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it("fits a 1280 wide window, so the row buttons stay on screen", () => {
    view();
    // 1030px is left beside the sidebar; the row menu takes 40.
    const width = screen.getByRole("table").style.minWidth;
    expect(Number(/(\d+)px/.exec(width)![1])).toBeLessThanOrEqual(990);
  });

  it("opens the logs of a container", () => {
    const onOpen = vi.fn();
    view(onOpen);
    fireEvent.click(screen.getAllByLabelText("docker.logs")[0]);
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ id: "web-id" }),
      "logs",
    );
  });
});

describe("the New container button", () => {
  it("asks for an empty form, not one named after the click", () => {
    const onCreate = vi.fn();
    render(
      <ContainersView
        nav={null}
        sessionId="s1"
        containers={containers}
        loaded
        onRefresh={vi.fn()}
        onOpen={vi.fn()}
        onCreate={onCreate}
        rollbacks={rollbacks}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "docker.create.title" }),
    );
    expect(onCreate).toHaveBeenCalledWith();
  });
});

describe("someone who may only look", () => {
  const readOnly = (error: string | null = null, rows = containers) =>
    render(
      <CanChangeContext.Provider value={false}>
        <ContainersView
          nav={null}
          sessionId="s1"
          containers={rows}
          loaded
          error={error}
          onRefresh={vi.fn()}
          onOpen={vi.fn()}
          rollbacks={rollbacks}
        />
      </CanChangeContext.Provider>,
    );

  it("gets no start, stop or restart, and keeps logs and shell", () => {
    readOnly();
    expect(screen.queryByLabelText("docker.stop")).toBeNull();
    expect(screen.queryByLabelText("docker.start")).toBeNull();
    expect(screen.queryByLabelText("docker.restart")).toBeNull();
    expect(screen.getAllByLabelText("docker.logs").length).toBe(2);
  });

  it("is told why the list is empty when it could not be read", () => {
    readOnly("permission denied", []);
    expect(screen.getByRole("alert").textContent).toContain(
      "permission denied",
    );
    expect(screen.queryByText("docker.noContainersFound")).toBeNull();
  });
});
