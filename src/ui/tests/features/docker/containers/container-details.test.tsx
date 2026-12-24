import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  containerDetails: vi.fn(),
  imageDefaults: vi.fn(),
  listNetworks: vi.fn(async () => [{ name: "app" }]),
  createContainer: vi.fn(async () => ({ success: true, containerId: "new" })),
  containerAction: vi.fn(async () => ({})),
  removeContainer: vi.fn(async () => ({})),
  setRestartPolicy: vi.fn(async () => ({ success: true })),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/features/docker/docker-api", () => ({
  useDockerApi: () => api,
  DockerApiError: class extends Error {},
}));
vi.mock("@/api/credentials-api", () => ({
  getCredentials: vi.fn(async () => []),
}));

import {
  copyForm,
  publishedPorts,
} from "@/features/docker/containers/container-details";
import { ContainerDetailsView } from "@/features/docker/containers/ContainerDetailsView";
import { ContainerPage } from "@/features/docker/containers/ContainerPage";
import { CreateContainerPage } from "@/features/docker/create/CreateContainerPage";
import type { Rollbacks } from "@/features/docker/use-rollbacks";
import type {
  ContainerDetails,
  DockerContainer,
  DockerHost,
} from "@/features/docker/types";

const SECRET = "hunter2-value";
const details = {
  Id: "abcdef1234567890",
  Name: "/web",
  Created: "2026-12-01T10:00:00Z",
  RestartCount: 3,
  State: {
    Running: true,
    StartedAt: "2026-12-02T10:00:00Z",
    FinishedAt: "0001-01-01T00:00:00Z",
  },
  Config: {
    Image: "nginx:1.27",
    User: "",
    WorkingDir: "/srv",
    Cmd: ["nginx", "-g", "daemon off;"],
    Entrypoint: ["/entry.sh"],
    Env: ["PATH=/usr/bin", `DB_PASSWORD=${SECRET}`],
    Labels: {
      maintainer: "image",
      team: "ops",
      "com.docker.compose.project": "site",
    },
  },
  HostConfig: {
    RestartPolicy: { Name: "always" },
    NetworkMode: "app",
    Memory: 512 * 1024 ** 2,
    NanoCpus: 1_500_000_000,
    PortBindings: {
      "80/tcp": [{ HostIp: "", HostPort: "8080" }],
      "53/udp": [{ HostIp: "127.0.0.1", HostPort: "5353" }],
      "443/tcp": null,
    },
    CapAdd: ["NET_ADMIN"],
    ShmSize: 64 * 1024 ** 2,
  },
  Mounts: [
    { Type: "volume", Name: "data", Destination: "/data", RW: true },
    { Type: "volume", Name: "a".repeat(64), Destination: "/cache", RW: true },
    { Type: "bind", Source: "/etc/site", Destination: "/etc/site", RW: false },
    { Type: "tmpfs", Destination: "/run" },
  ],
  NetworkSettings: { Networks: { app: { IPAddress: "172.18.0.2" } } },
} as ContainerDetails;
const image = {
  present: true,
  ports: [
    { container: "80", protocol: "tcp" as const },
    { container: "443", protocol: "tcp" as const },
  ],
  volumes: ["/cache"],
  env: [{ key: "PATH", value: "/usr/bin" }],
  command: "nginx -g 'daemon off;'",
  user: "",
  start: {
    entrypoint: ["/entry.sh"],
    workingDir: "/srv",
    healthcheck: null,
    labels: { maintainer: "image" },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  api.containerDetails.mockResolvedValue(details);
  api.imageDefaults.mockResolvedValue(image);
});

const values = (rows: object[]) =>
  rows.map((entry) => {
    const { id: _id, ...rest } = entry as { id: number };
    return rest;
  });

describe("copyForm", () => {
  it("keeps the container's own settings and leaves out the image's", () => {
    const { form, leftOut } = copyForm(details, image);
    expect(form).toMatchObject({
      name: "web-copy",
      image: "nginx:1.27",
      restart: "always",
      network: "app",
      command: "",
      user: "",
      memory: "512m",
      cpus: "1.5",
      privileged: false,
    });
    expect(values(form.ports)).toEqual([
      { host: "8080", container: "80", protocol: "tcp" },
      { ip: "127.0.0.1", host: "5353", container: "53", protocol: "udp" },
    ]);
    expect(values(form.mounts)).toEqual([
      { source: "data", target: "/data", readOnly: false },
      { source: "", target: "/cache", readOnly: false },
      { source: "/etc/site", target: "/etc/site", readOnly: true },
    ]);
    expect(values(form.env)).toEqual([{ key: "DB_PASSWORD", value: SECRET }]);
    expect(values(form.labels)).toEqual([{ key: "team", value: "ops" }]);
    expect(leftOut).toEqual(["--cap-add"]);
  });

  it("names every setting the form has no field for", () => {
    const { form, leftOut } = copyForm(
      {
        ...details,
        Config: {
          ...details.Config,
          Entrypoint: ["sh"],
          WorkingDir: "/other",
          Healthcheck: { Test: ["CMD", "true"] },
          Cmd: ["it's"],
          User: "1000",
        },
        HostConfig: {
          ...details.HostConfig,
          NetworkMode: "container:db",
          Memory: 1500,
          ShmSize: 1,
          ReadonlyRootfs: true,
        } as ContainerDetails["HostConfig"],
      },
      image,
    );
    expect(form).toMatchObject({
      network: "",
      command: "'it'\\''s'",
      user: "1000",
      memory: "1500",
    });
    expect(leftOut).toEqual([
      "--cap-add",
      "--read-only",
      "--shm-size",
      "--entrypoint",
      "--workdir",
      "--health-cmd",
      "--network",
    ]);
  });

  it("reads a container with nothing set", () => {
    expect(publishedPorts({})).toEqual([]);
    expect(
      copyForm({}, { ...image, start: undefined, command: "", env: [] }).form,
    ).toMatchObject({ name: "-copy", image: "", restart: "no" });
  });
});

describe("the Details tab", () => {
  const view = (state = "running") =>
    render(
      <ContainerDetailsView
        sessionId="s1"
        containerId="abc"
        containerState={state}
      />,
    );

  it("shows ports, volumes and addresses, with env values hidden", async () => {
    view();
    expect(await screen.findByText("nginx:1.27")).toBeTruthy();
    expect(screen.getByText("8080")).toBeTruthy();
    expect(screen.getByText("127.0.0.1:5353")).toBeTruthy();
    expect(screen.getByText("/etc/site (docker.create.readOnly)")).toBeTruthy();
    expect(screen.getByText("172.18.0.2")).toBeTruthy();
    expect(screen.getByText("DB_PASSWORD")).toBeTruthy();
    expect(screen.queryByText(SECRET)).toBeNull();
    fireEvent.click(screen.getByText("docker.details.showValues"));
    expect(screen.getByText(SECRET)).toBeTruthy();
    fireEvent.click(screen.getByText("docker.details.hideValues"));
    expect(screen.queryByText(SECRET)).toBeNull();
  });

  it("says why a stopped container ended", async () => {
    api.containerDetails.mockResolvedValue({
      ...details,
      State: {
        Running: false,
        ExitCode: 137,
        Error: "out of memory",
        FinishedAt: "2026-12-03T10:00:00Z",
      },
    });
    view("exited");
    expect(await screen.findByText("137")).toBeTruthy();
    expect(screen.getByText("out of memory")).toBeTruthy();
  });

  it("shows the error when the host does not answer", async () => {
    api.containerDetails.mockRejectedValue(new Error("no such container"));
    view();
    expect(await screen.findByText("no such container")).toBeTruthy();
  });
});

describe("Duplicate", () => {
  it("fills the form and creates the copy as shown", async () => {
    const onDone = vi.fn();
    render(
      <CreateContainerPage
        sessionId="s1"
        runtime="docker"
        copyOf="abc"
        onDone={onDone}
        onCancel={vi.fn()}
      />,
    );
    expect(await screen.findByText("docker.create.leftOut")).toBeTruthy();
    const command = document.querySelector("pre")?.textContent ?? "";
    expect(command).toContain("--name web-copy");
    expect(command).not.toContain("443");
    fireEvent.click(screen.getByText("docker.create.createOnly"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.createContainer).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({
        start: false,
        spec: expect.objectContaining({
          name: "web-copy",
          env: [{ key: "DB_PASSWORD", value: SECRET }],
        }),
      }),
    );
  });

  it("opens the empty form when the container is gone", async () => {
    api.containerDetails.mockRejectedValue(new Error("gone"));
    render(
      <CreateContainerPage
        sessionId="s1"
        runtime="docker"
        copyOf="abc"
        onDone={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(await screen.findByLabelText("docker.image")).toBeTruthy();
    expect(toast.error).toHaveBeenCalledWith("gone");
  });
});

describe("ContainerPage", () => {
  const rollbacks: Rollbacks = {
    of: () => undefined,
    busy: null,
    reload: () => {},
    restore: vi.fn(async () => {}),
    forget: async () => {},
  };
  const container = {
    id: "abc",
    name: "/web",
    image: "nginx",
    state: "running",
    status: "",
    ports: "",
    created: "",
  } as DockerContainer;
  const page = (props: Partial<Parameters<typeof ContainerPage>[0]> = {}) => {
    const all = {
      sessionId: "s1",
      container,
      host: { id: 1, name: "h", ip: "10.0.0.1", port: 22 } as DockerHost,
      tab: "details" as const,
      onTab: vi.fn(),
      onBack: vi.fn(),
      onRefresh: vi.fn(),
      onDuplicate: vi.fn(),
      rollbacks,
      canRestartPolicy: true,
      canBrowse: false,
      isVisible: true,
      ...props,
    };
    render(<ContainerPage {...all} />);
    return all;
  };

  it("restarts, stops and duplicates from the top row", async () => {
    const props = page();
    expect(await screen.findByText("nginx:1.27")).toBeTruthy();
    fireEvent.click(screen.getByText("docker.restart"));
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalled());
    expect(api.containerAction).toHaveBeenCalledWith("s1", "abc", "restart");
    fireEvent.pointerDown(screen.getByLabelText("More actions"), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByText("docker.duplicate"));
    expect(props.onDuplicate).toHaveBeenCalledWith(container);
  });

  it("shows stats and says a stopped container has none", () => {
    page({ tab: "stats", container: { ...container, state: "exited" } });
    expect(screen.getByText("docker.containerNotRunning")).toBeTruthy();
  });

  it("goes back when the container is gone", () => {
    page({ container: undefined });
    expect(screen.getByText("docker.containerNotFound")).toBeTruthy();
  });
});
