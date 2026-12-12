import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Host } from "@/plugin-host/sdk-ui";

const api = vi.hoisted(() => ({
  getCredentials: vi.fn(),
  getHostAuthOverride: vi.fn(),
  setHostAuthOverride: vi.fn(),
}));

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

const remote = vi.hoisted(() => ({
  get: vi.fn(),
}));

vi.mock("@/plugin-host/sdk-ui", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => api,
    () => ({
      getConnectedRemoteApi: vi.fn(async () => remote),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("sonner", () => ({ toast }));
vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string) => key,
      }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@termix-ssh/plugin-sdk/frontend", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string) => key,
      }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

import { HostAuthOverrideModal } from "@/features/classic-layout/sidebar/HostAuthOverrideModal";
import { canOverrideHostAuth } from "@/features/classic-layout/sidebar/host-permissions";
import { registerHostProtocol } from "@/plugin-host/testing-host";

const host = {
  id: "42",
  name: "Shared production",
  isShared: true,
  enableSsh: true,
  authOverrides: {
    ssh: {
      required: true,
      ownerAuthShared: false,
    },
  },
} as unknown as Host;

beforeEach(() => {
  api.getCredentials.mockReset();
  api.getHostAuthOverride.mockReset();
  api.setHostAuthOverride.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  remote.get.mockReset();
  api.getCredentials.mockResolvedValue([
    {
      id: 7,
      name: "Personal key",
      username: "alice",
      authType: "key",
    },
    {
      id: 8,
      name: "Fallback password",
      username: "alice",
      authType: "password",
    },
  ]);
  api.getHostAuthOverride.mockResolvedValue({ credentialId: 7 });
  api.setHostAuthOverride.mockResolvedValue({
    success: true,
    credentialId: 8,
  });
  remote.get.mockResolvedValue({ data: [] });
});

afterEach(cleanup);

describe("HostAuthOverrideModal", () => {
  it("loads the current selection and saves another owned credential", async () => {
    const onOpenChange = vi.fn();
    render(
      <HostAuthOverrideModal
        open
        onOpenChange={onOpenChange}
        host={host}
        protocol="ssh"
      />,
    );

    await screen.findByLabelText("hosts.sharing.authOverrideCredentialLabel");
    const select = document.querySelector("select") as HTMLSelectElement;
    expect((select as HTMLSelectElement).value).toBe("7");

    fireEvent.change(select, { target: { value: "8" } });
    fireEvent.click(screen.getByText("common.save"));

    await waitFor(() => {
      expect(api.getHostAuthOverride).toHaveBeenCalledWith(42, "ssh", null);
      expect(api.setHostAuthOverride).toHaveBeenCalledWith(42, "ssh", 8, null);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("clears the personal credential and explains when one is required", async () => {
    render(
      <HostAuthOverrideModal
        open
        onOpenChange={() => {}}
        host={host}
        protocol="ssh"
      />,
    );

    await screen.findByLabelText("hosts.sharing.authOverrideCredentialLabel");
    const select = document.querySelector("select") as HTMLSelectElement;
    expect(screen.getByText("hosts.sharing.noPersonalCredential")).toBeTruthy();
    fireEvent.change(select, { target: { value: "" } });
    expect(screen.getByText("hosts.sharing.authOverrideRequired")).toBeTruthy();
    fireEvent.click(screen.getByText("common.save"));

    await waitFor(() => {
      expect(api.setHostAuthOverride).toHaveBeenCalledWith(
        42,
        "ssh",
        null,
        null,
      );
    });
  });

  it("offers the preexisting shared authentication when the owner enables it", async () => {
    render(
      <HostAuthOverrideModal
        open
        onOpenChange={() => {}}
        host={{
          ...host,
          shareSshAuth: true,
          authOverrides: {
            ssh: {
              required: false,
              ownerAuthShared: true,
            },
          },
        }}
        protocol="ssh"
      />,
    );

    await screen.findByLabelText("hosts.sharing.authOverrideCredentialLabel");
    expect(
      screen.getByText("hosts.sharing.useSharedAuthentication"),
    ).toBeTruthy();
    expect(
      screen.getByText("hosts.sharing.authOverrideDescriptionShared"),
    ).toBeTruthy();
  });

  it("loads credentials and overrides from the server for a synced shared copy", async () => {
    remote.get.mockResolvedValue({
      data: [
        {
          id: 19,
          name: "Remote personal key",
          username: "alice",
          authType: "key",
        },
      ],
    });
    api.getHostAuthOverride.mockResolvedValue({ credentialId: 19 });

    render(
      <HostAuthOverrideModal
        open
        onOpenChange={() => {}}
        host={{ ...host, sharedCopy: true, syncId: "host-sync-42" } as Host}
        protocol="ssh"
      />,
    );

    await screen.findByLabelText("hosts.sharing.authOverrideCredentialLabel");
    const select = document.querySelector("select") as HTMLSelectElement;
    expect((select as HTMLSelectElement).value).toBe("19");
    expect(remote.get).toHaveBeenCalledWith("/credentials");
    expect(api.getCredentials).not.toHaveBeenCalled();
    expect(api.getHostAuthOverride).toHaveBeenCalledWith(
      42,
      "ssh",
      "host-sync-42",
    );
  });

  it("renders empty and load-error states", async () => {
    api.getCredentials.mockResolvedValueOnce([]);
    const { unmount } = render(
      <HostAuthOverrideModal
        open
        onOpenChange={() => {}}
        host={host}
        protocol="ssh"
      />,
    );
    expect(
      await screen.findByText("hosts.sharing.authOverrideNoCredentials"),
    ).toBeTruthy();
    unmount();

    api.getCredentials.mockRejectedValueOnce(new Error("offline"));
    render(
      <HostAuthOverrideModal
        open
        onOpenChange={() => {}}
        host={host}
        protocol="ssh"
      />,
    );
    expect(
      await screen.findByText("hosts.sharing.authOverrideLoadError"),
    ).toBeTruthy();
  });
});

describe("canOverrideHostAuth", () => {
  it("allows every shared permission level and excludes owners and disabled protocols", () => {
    for (const permissionLevel of [
      "connect",
      "view",
      "edit",
      "manage",
    ] as const) {
      expect(
        canOverrideHostAuth({ ...host, permissionLevel } as Host, "ssh"),
      ).toBe(true);
    }
    expect(
      canOverrideHostAuth({ ...host, isShared: false } as Host, "ssh"),
    ).toBe(false);
    expect(
      canOverrideHostAuth({ ...host, enableSsh: false } as Host, "ssh"),
    ).toBe(false);
    const dispose = registerHostProtocol({
      id: "rdp",
      pluginId: "demo",
      settingKey: "enableRdp",
      defaultPort: 3389,
      titleKey: "rdp",
      icon: () => null,
    });
    expect(
      canOverrideHostAuth(
        { ...host, pluginSettings: { demo: { enableRdp: true } } } as Host,
        "rdp",
      ),
    ).toBe(true);
    expect(canOverrideHostAuth(host, "rdp")).toBe(false);
    dispose();
    expect(
      canOverrideHostAuth(
        { ...host, pluginSettings: { demo: { enableRdp: true } } } as Host,
        "rdp",
      ),
    ).toBe(false);
  });
});
