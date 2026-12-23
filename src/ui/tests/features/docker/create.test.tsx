import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  listNetworks: vi.fn(async () => [{ name: "app" }]),
  imageDefaults: vi.fn(),
  createContainer: vi.fn(),
  resourceAction: vi.fn(async () => ({})),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/features/docker/docker-api", () => ({
  useDockerApi: () => api,
  DockerApiError: class extends Error {
    containerId?: string;
  },
}));
vi.mock("@/api/credentials-api", () => ({
  getCredentials: vi.fn(async () => []),
}));

import {
  emptyForm,
  mergeEnv,
  prefill,
  row,
  toSpec,
} from "@/features/docker/create/create-form";
import { CreateContainerPage } from "@/features/docker/create/CreateContainerPage";
import { DockerApiError } from "@/features/docker/docker-api";

const defaults = {
  present: true,
  ports: [{ container: "80", protocol: "tcp" as const }],
  volumes: ["/data"],
  env: [
    { key: "PATH", value: "/usr/bin" },
    { key: "MODE", value: "prod" },
  ],
  command: "nginx",
  user: "",
};

beforeEach(() => {
  api.imageDefaults.mockReset().mockResolvedValue(defaults);
  api.createContainer
    .mockReset()
    .mockResolvedValue({ success: true, containerId: "abc" });
});

describe("the create form", () => {
  it("fills from the image and leaves its defaults out of the command", () => {
    const form = prefill(emptyForm("nginx"), defaults);
    expect(form.ports).toMatchObject([{ host: "80", container: "80" }]);
    expect(form.mounts).toMatchObject([{ source: "", target: "/data" }]);
    expect(form.env).toMatchObject([{ key: "MODE", value: "prod" }]);
    expect(toSpec(form, defaults)).toMatchObject({
      image: "nginx",
      mounts: [],
      env: [],
    });
  });

  it("keeps what the user typed when the image changes", () => {
    const first = prefill(emptyForm("nginx"), defaults);
    first.env.push(row({ key: "OWN", value: "1" }));
    const second = prefill(first, {
      ...defaults,
      ports: [{ container: "6379", protocol: "tcp" }],
      volumes: [],
      env: [],
    });
    expect(second.env.map((item) => item.key)).toEqual(["OWN"]);
    expect(second.ports.map((item) => item.container)).toEqual(["6379"]);
  });

  it("sets pasted variables over the ones already there", () => {
    const env = mergeEnv(
      [row({ key: "A", value: "1" }), row({ key: "", value: "" })],
      [
        { key: "A", value: "2" },
        { key: "B", value: "3" },
      ],
    );
    expect(env.map(({ key, value }) => [key, value])).toEqual([
      ["A", "2"],
      ["B", "3"],
    ]);
  });
});

function page(onDone = vi.fn()) {
  render(
    <CreateContainerPage
      sessionId="s1"
      runtime="docker"
      image="nginx"
      onDone={onDone}
      onCancel={vi.fn()}
    />,
  );
  return onDone;
}

const command = () => document.querySelector("pre")?.textContent ?? "";

describe("CreateContainerPage", () => {
  it("shows the command and creates what it shows", async () => {
    const onDone = page();
    await waitFor(() => expect(command()).toContain("-p 80:80"));
    fireEvent.click(screen.getByText("docker.create.pasteEnv"));
    fireEvent.change(screen.getByLabelText("docker.create.pasteEnv"), {
      target: { value: "TOKEN='a b'" },
    });
    fireEvent.click(screen.getByText("docker.create.addPasted"));
    expect(command()).toContain("-e 'TOKEN=a b'");

    fireEvent.click(screen.getByText("docker.create.createStart"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.createContainer).toHaveBeenCalledWith("s1", {
      spec: expect.objectContaining({
        image: "nginx",
        restart: "unless-stopped",
        env: [{ key: "TOKEN", value: "a b" }],
      }),
      start: true,
      login: undefined,
    });
  });

  it("says what is wrong and sends nothing", async () => {
    page();
    fireEvent.change(screen.getByLabelText("docker.image"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByText("docker.create.createOnly"));
    expect(await screen.findByText("docker.create.problem.image")).toBeTruthy();
    expect(api.createContainer).not.toHaveBeenCalled();
  });

  it("offers to pull an image the host does not have", async () => {
    api.imageDefaults.mockResolvedValue({ ...defaults, present: false });
    page();
    fireEvent.click(await screen.findByText("docker.create.pullNow"));
    await waitFor(() =>
      expect(api.resourceAction).toHaveBeenCalledWith("s1", "pull-image", {
        image: "nginx",
        login: undefined,
      }),
    );
  });

  it("goes to the list when the container was made but did not start", async () => {
    const error = new DockerApiError("port is already allocated");
    Object.assign(error, { containerId: "abc" });
    api.createContainer.mockRejectedValue(error);
    const onDone = page();
    fireEvent.click(screen.getByText("docker.create.createStart"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith("docker.create.notStarted");
  });

  it("warns about a privileged container", () => {
    page();
    fireEvent.click(screen.getByText("settings.advanced"));
    fireEvent.click(
      screen.getByRole("switch", { name: "docker.create.privileged" }),
    );
    expect(screen.getByText("docker.create.warning.privileged")).toBeTruthy();
    expect(command()).toContain("--privileged");
  });
});
