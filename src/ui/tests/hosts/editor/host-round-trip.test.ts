import { describe, expect, it } from "vitest";
import {
  buildHostEditorPayload,
  createHostEditorForm,
} from "@/hosts/editor/host-form-data";
import type { Host } from "@/types/ui-types";
import type { SSHHostWithStatus } from "@/api/types";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { registerHostProtocol } from "@/plugin-host/testing-host";
import saved from "./saved-host.json";

const host = {
  id: 4,
  name: "web",
  ip: "10.0.0.4",
  port: 2222,
  sshPort: 2222,
  username: "deploy",
  folder: "prod/eu",
  parentHostId: 2,
  tags: ["a", "b"],
  pin: true,
  authType: "key",
  shareSshAuth: true,
  hasPassword: true,
  hasKey: true,
  hasKeyPassword: true,
  hasSudoPassword: true,
  keyType: "ssh-ed25519",
  credentialId: null,
  overrideCredentialUsername: true,
  notes: "rack 4",
  icon: "debian",
  useSocks5: true,
  socks5Host: "proxy",
  socks5Port: 1081,
  socks5Username: "pu",
  socks5Password: "pp",
  socks5ProxyChain: [],
  connectionOrigin: "local",
  localOnly: false,
  forceKeyboardInteractive: true,
  jumpHosts: [{ hostId: "2" }, { hostId: "3" }],
  portKnockSequence: [{ port: 7000, protocol: "udp", delay: 50 }],
  statusCheckEnabled: false,
  statusCheckInterval: 120,
  defaultOverrides: { "core.agentForwarding": true },
  sshOptions: {
    keepaliveInterval: 15,
    keepaliveCountMax: 9,
    allowLegacyAlgorithms: false,
    agentForwarding: true,
    ipFamily: "ipv6",
    agentSocketPath: "",
    agentIdentity: "",
    environmentVariables: [{ key: "LANG", value: "C" }],
  },
} as unknown as Host;

describe("host form round trip", () => {
  it("sends back every saved value when nothing was changed", () => {
    const payload = buildHostEditorPayload(createHostEditorForm(host), {
      enableSsh: true,
    });
    expect(payload).toMatchObject({
      connectionType: "ssh",
      name: "web",
      ip: "10.0.0.4",
      port: 2222,
      sshPort: 2222,
      username: "deploy",
      folder: "prod/eu",
      parentHostId: 2,
      tags: ["a", "b"],
      pin: true,
      authType: "key",
      shareSshAuth: true,
      keyType: "ssh-ed25519",
      overrideCredentialUsername: true,
      notes: "rack 4",
      icon: "debian",
      useSocks5: true,
      socks5Host: "proxy",
      socks5Port: 1081,
      socks5Username: "pu",
      socks5Password: "pp",
      socks5ProxyChain: null,
      connectionOrigin: "local",
      localOnly: false,
      enableSsh: true,
      forceKeyboardInteractive: true,
      jumpHosts: [{ hostId: 2 }, { hostId: 3 }],
      portKnockSequence: [{ port: 7000, protocol: "udp", delay: 50 }],
      statusCheckEnabled: false,
      statusCheckInterval: 120,
      defaultOverrides: { "core.agentForwarding": true },
      sshOptions: {
        keepaliveInterval: 15,
        keepaliveCountMax: 9,
        allowLegacyAlgorithms: false,
        agentForwarding: true,
        ipFamily: "ipv6",
        environmentVariables: [{ key: "LANG", value: "C" }],
      },
    });
    // Stored secrets are never sent back, so the server keeps them.
    expect(payload.password).toBeUndefined();
    expect(payload.key).toBeUndefined();
    expect(payload.keyPassword).toBeUndefined();
    expect(payload.sudoPassword).toBeUndefined();
  });

  it("keeps a proxy chain in chain mode", () => {
    const chain = [
      { host: "a", port: 1080, type: 5 },
      { host: "b", port: 1080, type: 5 },
    ];
    const payload = buildHostEditorPayload(
      createHostEditorForm({ ...host, socks5ProxyChain: chain } as Host),
      { enableSsh: true },
    );
    expect(payload.socks5ProxyChain).toEqual(chain);
    expect(payload.socks5Host).toBeNull();
  });

  it("leaves SSH only values alone when SSH is off", () => {
    const payload = buildHostEditorPayload(createHostEditorForm(host), {
      enableSsh: false,
    });
    expect(payload).not.toHaveProperty("sshOptions");
    expect(payload).not.toHaveProperty("sudoPassword");
  });
});

/**
 * The same hosts the server test saves and reads back
 * (host-form-round-trip.test.ts), loaded into the form and sent again.
 */
describe("every field of the host form", () => {
  const cases = Object.keys(saved.cases) as (keyof typeof saved.cases)[];
  const form = (name: keyof typeof saved.cases) =>
    createHostEditorForm(
      sshHostToHost(saved.read[name] as unknown as SSHHostWithStatus),
    );
  /** Without what only the server holds: an empty, absent or saved secret. */
  const withoutSecrets = (payload: object) => {
    const copy = JSON.parse(JSON.stringify(payload));
    for (const secret of saved.secrets) delete copy[secret];
    for (const login of Object.values(copy.protocolAuth ?? {}))
      delete (login as { password?: string } | null)?.password;
    return copy;
  };

  it.each(cases)("sends back what it loaded (%s)", (name) => {
    const dispose = registerHostProtocol({
      id: "rdp",
      pluginId: "remote-desktop",
      settingKey: "enableRdp",
      label: "RDP",
    } as never);
    try {
      const sent = saved.cases[name];
      const payload = buildHostEditorPayload(form(name), {
        enableSsh: true,
        enableRdp: !!sent.protocolAuth.rdp,
      });
      const expected = withoutSecrets(sent) as Record<string, unknown>;
      // The server takes an empty folder and no folder as the same.
      if (!expected.folder) expected.folder = "";
      expect(withoutSecrets(payload)).toEqual(expected);
      // Saved secrets are left out, so the server keeps them.
      expect(payload.password ?? null).toBeNull();
      expect(payload.key ?? null).toBeNull();
      expect(payload.sudoPassword ?? null).toBeNull();
    } finally {
      dispose();
    }
  });

  it("loads every field, so a new one has to be added to these hosts", () => {
    const fresh = createHostEditorForm(null);
    // Kept by the form alone, saved by a plugin's own route, or (the proxy
    // password) kept by the server and never sent.
    const notLoaded = [
      "tagInput",
      "keySubTab",
      "pluginSettings",
      "socks5Password",
    ];
    const untouched = Object.keys(fresh).filter((field) => {
      const key = field as keyof typeof fresh;
      return cases.every(
        (name) =>
          JSON.stringify(form(name)[key]) === JSON.stringify(fresh[key]),
      );
    });
    expect(untouched.filter((field) => !notLoaded.includes(field))).toEqual([]);
  });
});
