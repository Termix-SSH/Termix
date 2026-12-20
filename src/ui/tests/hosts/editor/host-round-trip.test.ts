import { describe, expect, it } from "vitest";
import {
  buildHostEditorPayload,
  createHostEditorForm,
} from "@/hosts/editor/host-form-data";
import type { Host } from "@/types/ui-types";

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
