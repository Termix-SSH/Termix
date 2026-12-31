import os from "node:os";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import net, { type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTunnelManager } from "../../../features/tunnels/manager.js";
import type { TunnelConfig } from "../../../features/tunnels/types.js";
import { host, manifest, withHosts } from "./helpers";

/** Only an admin may end a tunnel on the Termix server itself. */

const who = vi.hoisted(() => ({ admin: false, desktop: false }));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ isAdmin: async () => who.admin }),
  },
}));
vi.mock("../../../http/embedded-host.js", () => ({
  isEmbeddedBackend: () => who.desktop,
}));

class FakeClient extends EventEmitter {
  forwardIn = vi.fn(
    (_h: string, port: number, cb: (e?: Error, p?: number) => void) =>
      cb(undefined, port),
  );
  unforwardIn = vi.fn();
  end = vi.fn(() => this.emit("close"));
}

let manager: ReturnType<typeof createTunnelManager> | null = null;
let server: net.Server | null = null;
afterEach(() => {
  manager?.dispose();
  manager = null;
  server?.close();
  server = null;
  who.admin = false;
  who.desktop = false;
});

const config = (bindHost: string, endpointPort = 80): TunnelConfig => ({
  name: "t",
  mode: "remote",
  bindHost,
  sourceHostId: 7,
  tunnelIndex: 0,
  requestingUserId: "user-1",
  hostName: "web",
  sourceIP: "10.0.0.5",
  sourceSSHPort: 22,
  sourceUsername: "root",
  endpointHost: "127.0.0.1",
  sourcePort: 9000,
  endpointPort,
  maxRetries: 0,
  retryInterval: 0,
  autoStart: false,
});

function setup() {
  const client = new FakeClient();
  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    actor: "user-1",
    sshClient: client,
  });
  withHosts(mock, { "user-1": [host()] });
  manager = createTunnelManager(mock.ctx);
  return client;
}

const connect = (bindHost: string, port?: number) =>
  manager!.connect(config(bindHost, port), 0, { throwOnError: true });

const ownAddresses = Object.values(os.networkInterfaces())
  .flat()
  .map((entry) => entry!.address);

describe("where an ordinary user's tunnel may end", () => {
  it.each([
    "127.0.0.1",
    "127.8.0.1",
    "localhost",
    "0.0.0.0",
    "::1",
    "::ffff:127.0.0.1",
    "169.254.169.254",
    ...ownAddresses,
  ])("is never %s", async (address) => {
    const client = setup();
    await expect(connect(address)).rejects.toThrow("Only an admin");
    expect(client.forwardIn).not.toHaveBeenCalled();
  });

  it("is checked again by what a name resolves to when dialed", async () => {
    const client = setup();
    const reached = vi.fn();
    server = net.createServer(reached);
    // Before the fake lookup, which listen would use up on some Node versions.
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    const dns = await import("node:dns");
    const answers = vi
      .spyOn(dns.default, "lookup")
      .mockImplementationOnce(((
        _h: string,
        _o: unknown,
        done: (...args: unknown[]) => void,
      ) => done(null, [{ address: "10.1.2.3", family: 4 }])) as never)
      .mockImplementationOnce(((
        _h: string,
        _o: unknown,
        done: (...args: unknown[]) => void,
      ) => done(null, [{ address: "127.0.0.1", family: 4 }])) as never);
    await connect("rebind.test", (server.address() as AddressInfo).port);
    const channel = new PassThrough();
    client.emit("tcp connection", { destPort: 9000 }, () => channel, vi.fn());

    await vi.waitFor(() => expect(channel.destroyed).toBe(true));
    expect(reached).not.toHaveBeenCalled();
    answers.mockRestore();
  });

  it("is anywhere else", async () => {
    const client = setup();
    await connect("10.1.2.3");
    expect(client.forwardIn).toHaveBeenCalled();
  });
});

describe("who may end a tunnel on the server", () => {
  it("is an admin", async () => {
    who.admin = true;
    const client = setup();
    await connect("127.0.0.1");
    expect(client.forwardIn).toHaveBeenCalled();
  });

  it("is the person using the desktop app", async () => {
    who.desktop = true;
    const client = setup();
    await connect("127.0.0.1");
    expect(client.forwardIn).toHaveBeenCalled();
  });

  it("still never reaches the metadata service", async () => {
    who.admin = true;
    setup();
    await expect(connect("169.254.169.254")).rejects.toThrow(
      "can't end at that address",
    );
  });
});
