import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import type { PluginApiClient } from "@/app-api";
import * as plugin from "@/features/docker/index";
import { manifest as manifestJson } from "../../../../backend/features/docker/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["docker"];

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

function host(enableDocker: boolean) {
  return {
    id: "7",
    name: "box",
    ip: "10.0.0.7",
    port: 22,
    username: "root",
    enableSsh: true,
    pluginSettings: { docker: { enableDocker } },
  };
}

function stubApi(
  connectResult: Record<string, unknown>,
  validation: Record<string, unknown> = {
    available: true,
    version: "27.1.1",
    runtime: "docker",
  },
) {
  const post = vi.fn(async (url: string) => {
    if (url === "/ssh/connect") return { data: connectResult };
    return { data: { success: true } };
  });
  const get = vi.fn(async (url: string) => {
    if (url.startsWith("/validate/")) {
      return { data: validation };
    }
    if (url.startsWith("/updates/")) return { data: { images: {} } };
    if (url.includes("/abc123")) {
      return { data: { logs: "", stats: null } };
    }
    if (url.startsWith("/containers/")) {
      return {
        data: [
          {
            id: "abc123",
            name: "web",
            image: "nginx",
            status: "Up",
            state: "running",
            ports: "",
            created: "",
          },
        ],
      };
    }
    return { data: {} };
  });
  return {
    post,
    get,
    delete: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
  } as unknown as {
    post: typeof post;
    get: typeof get;
  } & PluginApiClient;
}

describe("DockerScreen", () => {
  it("says Docker is off for a host without the switch", async () => {
    const api = stubApi({ success: true });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      hosts: [host(false)],
      api,
    });
    rendered.renderTab("docker", {
      host: host(false),
      label: "box",
      isVisible: true,
    });
    // The first render in a file can take over a second on a busy machine.
    expect(
      await screen.findByRole(
        "heading",
        { name: "Docker is not enabled for this host" },
        { timeout: 5000 },
      ),
    ).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("connects through the plugin api and lists containers", async () => {
    const api = stubApi({ success: true, status: "success" });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      hosts: [host(true)],
      api,
    });
    rendered.renderTab("docker", {
      host: host(true),
      label: "box",
      isVisible: true,
    });
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/ssh/connect",
        expect.objectContaining({ hostId: 7 }),
      ),
    );
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(
        expect.stringMatching(/^\/validate\//),
      ),
    );
  });

  it("opens the container a host tree asked for", async () => {
    const api = stubApi({ success: true, status: "success" });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      hosts: [host(true)],
      api,
    });
    rendered.renderTab("docker", {
      host: host(true),
      label: "box",
      isVisible: true,
      tab: {
        id: "docker-1",
        instanceId: "docker-1",
        type: "docker",
        label: "box",
        data: { focus: { container: "web" } },
      },
    });
    // The detail view loads that container.
    await waitFor(() =>
      expect(
        api.get.mock.calls.some(([url]) => String(url).includes("/abc123")),
      ).toBe(true),
    );
  });

  it("opens the code prompt when the host asks for one", async () => {
    const api = stubApi({
      requires_totp: true,
      sessionId: "s1",
      prompt: "Verification code:",
    });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      hosts: [host(true)],
      api,
    });
    rendered.renderTab("docker", {
      host: host(true),
      label: "box",
      isVisible: true,
    });
    expect(await screen.findByText("Verification code:")).toBeTruthy();
  });

  it("asks for the second factor first when the server wants it", async () => {
    const api = stubApi({ success: true, status: "success" });
    api.post.mockRejectedValueOnce({
      response: {
        status: 403,
        data: {
          code: "access-required",
          requestTab: "connect-verify",
          requestKind: "verify",
        },
      },
    });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      hosts: [host(true)],
      api,
    });
    rendered.renderTab("docker", {
      host: host(true),
      label: "box",
      isVisible: true,
    });
    expect(
      await screen.findByText(featureStringsJson.auth.stepUp.connect),
    ).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Docker was not found")).toBeNull();
  });

  it("says Docker was not found and offers the host settings", async () => {
    const api = stubApi(
      { success: true, status: "success" },
      { available: false, code: "NOT_INSTALLED", error: "docker: not found" },
    );
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      hosts: [host(true)],
      api,
    });
    rendered.renderTab("docker", {
      host: host(true),
      label: "box",
      isVisible: true,
    });
    expect(
      await screen.findByRole("heading", { name: "Docker was not found" }),
    ).toBeTruthy();
    expect(screen.getByText("Check again")).toBeTruthy();
  });
});

describe("a dropped session", () => {
  it("connects again instead of failing forever", async () => {
    const api = stubApi({ success: true, status: "success" });
    const answer = api.get.getMockImplementation();
    let dropped = true;
    api.get.mockImplementation(async (url: string) => {
      if (dropped && /^\/containers\/[^/]+$/.test(url)) {
        dropped = false;
        throw {
          response: {
            status: 400,
            data: { error: "gone", code: "SESSION_GONE" },
          },
        };
      }
      return answer!(url);
    });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      hosts: [host(true)],
      api,
    });
    rendered.renderTab("docker", {
      host: host(true),
      label: "box",
      isVisible: true,
    });
    await waitFor(
      () =>
        expect(
          api.post.mock.calls.filter(([url]) => url === "/ssh/connect"),
        ).toHaveLength(2),
      { timeout: 5000 },
    );
    expect(await screen.findByText("web")).toBeTruthy();
  });
});
