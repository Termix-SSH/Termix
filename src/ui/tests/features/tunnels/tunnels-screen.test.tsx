import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { PluginApiClient } from "@/app-api";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/tunnels/index";
import { resetSavedTunnels } from "@/features/tunnels/saved-tunnels";
import { manifest as manifestJson } from "../../../../backend/features/tunnels/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["tunnels"];

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useToast: () => toast,
}));

const manifest = manifestJson as unknown as PluginManifest;

const tunnel = (sourcePort: number, endpointPort: number, extra = {}) => ({
  scope: "s2s",
  mode: "local",
  sourcePort,
  endpointHost: "db",
  endpointPort,
  maxRetries: 3,
  retryInterval: 10,
  autoStart: false,
  ...extra,
});

const webHost = {
  id: "7",
  name: "web",
  ip: "10.0.0.5",
  port: 22,
  username: "root",
  enableSsh: true,
  pluginSettings: { tunnels: { enableTunnel: true } },
};

const appHost = { ...webHost, id: "9", name: "app", ip: "10.0.0.9" };

const offHost = {
  ...webHost,
  id: "8",
  name: "quiet",
  pluginSettings: { tunnels: { enableTunnel: false } },
};

function stubApi(
  connections = [tunnel(8080, 5432), tunnel(9090, 80, { autoStart: true })],
  post: PluginApiClient["post"] = vi.fn(async () => ({
    data: {},
  })) as unknown as PluginApiClient["post"],
): PluginApiClient {
  return {
    get: vi.fn(async (url: string) => ({
      data: url === "/saved" ? [{ hostId: 7, connections }] : {},
    })),
    post,
    put: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  } as PluginApiClient;
}

let rendered: RenderedPluginApp | null = null;

// Radix Select scrolls the picked option into view; jsdom has no layout.
Element.prototype.scrollIntoView ??= vi.fn();

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  resetSavedTunnels();
  vi.clearAllMocks();
});

async function open(
  api: PluginApiClient,
  { host, hosts }: { host?: typeof webHost; hosts?: (typeof webHost)[] } = {},
) {
  rendered = await renderWithApp(plugin, {
    manifest,
    locales,
    api,
    hosts: hosts ?? [webHost, appHost, offHost],
  });
  rendered.renderTab("tunnel", host ? { host } : {});
  await screen.findByText("db:5432");
}

function rowOf(text: string): HTMLElement {
  return screen.getByText(text).closest("tr") as HTMLElement;
}

async function rowMenu(text: string, item: string) {
  const button = within(rowOf(text)).getByRole("button", {
    name: "More actions",
  });
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

describe("tunnels table", () => {
  it("only shows the tunnels of a host shared without edit access", async () => {
    const shared = { ...webHost, isShared: true, permissionLevel: "view" };
    const edited = { ...shared, permissionLevel: "edit" };
    await open(stubApi(), { hosts: [shared] });
    const row = within(rowOf("db:5432"));
    expect(row.queryByRole("button", { name: /^start$/i })).toBeNull();
    expect(row.queryByRole("button", { name: "More actions" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: locales.screen.addTunnel })
        .hasAttribute("disabled"),
    ).toBe(true);
    await rendered?.deactivate();
    resetSavedTunnels();
    await open(stubApi(), { hosts: [edited] });
    within(rowOf("db:5432")).getByRole("button", { name: /^start$/i });
  });

  it("shows every tunnel with where it listens, where it goes and start at boot", async () => {
    await open(stubApi());
    const first = rowOf("db:5432");
    expect(within(first).getByText("127.0.0.1:8080")).toBeTruthy();
    expect(within(first).getByText(locales.screen.onServer)).toBeTruthy();
    expect(within(first).getByText("through web")).toBeTruthy();
    expect(within(first).getByText(locales.screen.kindLocal)).toBeTruthy();
    expect(
      within(rowOf("db:80")).getByText(locales.screen.bootYes),
    ).toBeTruthy();
    expect(within(first).queryByText(locales.screen.bootYes)).toBeNull();
  });

  it("starts a tunnel by name through the api and says nothing when it works", async () => {
    const api = stubApi();
    await open(api);
    fireEvent.click(
      within(rowOf("db:5432")).getByRole("button", { name: /^start$/i }),
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/connect",
        expect.objectContaining({ name: "7::0::web::8080::db::5432" }),
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says so when a tunnel can't start", async () => {
    const post = vi.fn(async () => {
      throw new Error("nope");
    }) as unknown as PluginApiClient["post"];
    await open(stubApi(undefined, post));
    fireEvent.click(
      within(rowOf("db:5432")).getByRole("button", { name: /^start$/i }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        locales.tunnels.manualControlError,
      ),
    );
  });

  it("filters with the search box", async () => {
    await open(stubApi());
    fireEvent.change(screen.getByPlaceholderText(locales.screen.search), {
      target: { value: "9090" },
    });
    expect(screen.queryByText("db:5432")).toBeNull();
    expect(screen.getByText("db:80")).toBeTruthy();
  });

  it("leaves out hosts with tunnels turned off", async () => {
    await open(stubApi());
    expect(screen.queryByText(/quiet/)).toBeNull();
  });

  it("says why Add tunnel is off when no host has tunnels on", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stubApi([]),
      hosts: [offHost],
    });
    rendered.renderTab("tunnel", {});
    expect(await screen.findByText(locales.screen.noHosts)).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: locales.screen.addTunnel,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("only shows the host's tunnels when opened for a host", async () => {
    const api = {
      ...stubApi(),
      get: vi.fn(async (url: string) => ({
        data:
          url === "/saved"
            ? [
                { hostId: 7, connections: [tunnel(8080, 5432)] },
                { hostId: 9, connections: [tunnel(7000, 6379)] },
              ]
            : {},
      })),
    } as PluginApiClient;
    await open(api, { host: webHost });
    expect(screen.queryByText("db:6379")).toBeNull();
  });
});

describe("tunnel form", () => {
  it("adds a tunnel with a sentence saying what it does, keeping the others", async () => {
    const api = stubApi();
    await open(api, { host: webHost });
    fireEvent.click(
      screen.getByRole("button", { name: locales.screen.addTunnel }),
    );
    expect(await screen.findByTestId("tunnel-sentence")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(locales.screen.sendHost), {
      target: { value: "cache" },
    });
    fireEvent.change(screen.getByLabelText(locales.screen.sendPort), {
      target: { value: "6379" },
    });
    expect(screen.getByTestId("tunnel-sentence").textContent).toBe(
      "127.0.0.1:8080 on the Termix server goes to cache:6379 through web.",
    );
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const [url, body] = (api.put as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("/saved/7");
    expect(body.connections).toHaveLength(3);
    expect(body.connections[0]).toMatchObject({ sourcePort: 8080 });
    expect(body.connections[2]).toMatchObject({
      scope: "s2s",
      mode: "local",
      bindHost: "127.0.0.1",
      sourcePort: 8080,
      endpointHost: "cache",
      endpointPort: 6379,
    });
  });

  it("edits just the tunnel whose menu was used", async () => {
    const api = stubApi();
    await open(api);
    await rowMenu("db:80", locales.tunnels.edit);
    expect(await screen.findByText(locales.screen.editTitle)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(locales.screen.sendPort), {
      target: { value: "8443" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const [, body] = (api.put as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(body.connections).toHaveLength(2);
    expect(body.connections[0]).toMatchObject({ endpointPort: 5432 });
    expect(body.connections[1]).toMatchObject({
      endpointPort: 8443,
      autoStart: true,
    });
  });

  it("explains a remote tunnel and refuses a listen address that is not a host", async () => {
    const api = stubApi();
    await open(api, { host: webHost });
    fireEvent.click(
      screen.getByRole("button", { name: locales.screen.addTunnel }),
    );
    fireEvent.click(
      await screen.findByRole("radio", { name: locales.screen.kindRemote }),
    );
    fireEvent.change(screen.getByLabelText(locales.screen.listenAddress), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText(locales.screen.listenPort), {
      target: { value: "9000" },
    });
    fireEvent.change(screen.getByLabelText(locales.screen.sendHost), {
      target: { value: "127.0.0.1" },
    });
    fireEvent.change(screen.getByLabelText(locales.screen.sendPort), {
      target: { value: "3000" },
    });
    expect(screen.getByTestId("tunnel-sentence").textContent).toBe(
      "127.0.0.1:9000 on web goes to 127.0.0.1:3000 on the Termix server.",
    );
    fireEvent.change(screen.getByLabelText(locales.screen.listenAddress), {
      target: { value: "somewhere" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    expect(
      await screen.findByText(locales.screen.remoteNeedsHost),
    ).toBeTruthy();
    expect(api.put).not.toHaveBeenCalled();
  });

  it("shows a bad port under its own field after a save try", async () => {
    const api = stubApi();
    await open(api, { host: webHost });
    fireEvent.click(
      screen.getByRole("button", { name: locales.screen.addTunnel }),
    );
    const listen = await screen.findByLabelText(locales.screen.listenPort);
    fireEvent.change(listen, { target: { value: "99999" } });
    expect(screen.queryByText(locales.screen.invalidPort)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    const error = await screen.findByText(locales.screen.invalidPort);
    const row = listen.closest("[data-slot=form-row]") as HTMLElement;
    expect(row.contains(error)).toBe(true);
    const send = screen.getByLabelText(locales.screen.sendPort);
    expect(
      (send.closest("[data-slot=form-row]") as HTMLElement).contains(error),
    ).toBe(false);
    expect(api.put).not.toHaveBeenCalled();
  });

  it("moves a tunnel to another host", async () => {
    const api = stubApi();
    await open(api);
    await rowMenu("db:5432", locales.tunnels.edit);
    fireEvent.click(await screen.findByLabelText(locales.screen.fieldHost));
    fireEvent.click((await screen.findAllByRole("option", { name: "app" }))[0]);
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect((api.put as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2),
    );
    const calls = (api.put as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0][0]).toBe("/saved/9");
    expect(calls[0][1].connections[0]).toMatchObject({ endpointPort: 5432 });
    expect(calls[1][0]).toBe("/saved/7");
    expect(calls[1][1].connections).toHaveLength(1);
  });

  it("keeps the tunnel where it was when the other host refuses it", async () => {
    const api = stubApi();
    await open(api);
    (api.put as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("Access denied"),
    );
    await rowMenu("db:5432", locales.tunnels.edit);
    fireEvent.click(await screen.findByLabelText(locales.screen.fieldHost));
    fireEvent.click((await screen.findAllByRole("option", { name: "app" }))[0]);
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await screen.findByText(/access denied|could not/i);
    expect(api.put).toHaveBeenCalledOnce();
  });

  it("warns when others could use the listening port", async () => {
    await open(stubApi());
    await rowMenu("db:5432", locales.tunnels.edit);
    const address = await screen.findByLabelText(locales.screen.listenAddress);
    expect(screen.queryByTestId("listen-warning")).toBeNull();
    fireEvent.change(address, { target: { value: "0.0.0.0" } });
    expect(screen.getByTestId("listen-warning").textContent).toBe(
      locales.screen.openOnServer,
    );
    fireEvent.change(address, { target: { value: "127.0.0.2" } });
    expect(screen.queryByTestId("listen-warning")).toBeNull();
  });

  it("deletes a tunnel after asking", async () => {
    const api = stubApi();
    await open(api);
    await rowMenu("db:5432", "Delete");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const [url, body] = (api.put as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("/saved/7");
    expect(body.connections).toEqual([tunnel(9090, 80, { autoStart: true })]);
  });
});

describe("more menu", () => {
  it("opens X11 apps", async () => {
    await open(stubApi());
    fireEvent.pointerDown(
      screen.getByRole("button", { name: locales.screen.more }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: locales.x11.title }),
    );
    expect(await screen.findByText(locales.x11.title)).toBeTruthy();
  });
});

describe("the host filter", () => {
  it("names the host it opened for, even without tunnels", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stubApi(),
      hosts: [webHost, appHost, offHost],
    });
    rendered.renderTab("tunnel", { host: appHost });
    const filter = await screen.findByRole("combobox", {
      name: locales.screen.allHosts,
    });
    expect(filter.textContent).toContain("app");
  });
});
