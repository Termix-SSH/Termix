import { describe, expect, it } from "vitest";
import type { PluginHostRecord } from "@/app-api";
import {
  directWebUrl,
  webListener,
  type WebListener,
} from "@/features/tunnels/web-open";
import {
  draftFrom,
  draftProblem,
  newDraft,
  socketEnds,
  tunnelFrom,
} from "@/features/tunnels/tunnel-draft";
import { tunnelEnds, type TunnelRow } from "@/features/tunnels/tunnel-model";
import { normalizeClientTunnel } from "@/features/tunnels/c2s-tunnel-config-utils";

const web = {
  id: 1,
  name: "web",
  ip: "10.0.0.5",
} as unknown as PluginHostRecord;
const db = { id: 2, name: "db", ip: "10.0.0.9" } as unknown as PluginHostRecord;
const hosts = [web, db];

function row(tunnel: object, place: "server" | "client" = "server"): TunnelRow {
  return {
    key: "k",
    index: 0,
    place,
    host: web,
    hostId: 1,
    tunnel: {
      mode: "local",
      sourcePort: 8080,
      endpointPort: 80,
      maxRetries: 0,
      retryInterval: 0,
      autoStart: false,
      ...tunnel,
    },
  };
}

describe("where a forward listens", () => {
  it.each([
    [{}, "server", { on: "server", address: "127.0.0.1", port: 8080 }],
    [{ endpointHost: "db" }, "server", { on: "host", host: web, port: 8080 }],
    [
      { mode: "remote", endpointHost: "db", bindHost: "0.0.0.0" },
      "server",
      { on: "host", host: db, address: "0.0.0.0", port: 80 },
    ],
    [
      { mode: "remote", endpointHost: "web" },
      "server",
      { on: "host", host: web, address: "127.0.0.1", port: 8080 },
    ],
    [{}, "client", { on: "computer", port: 8080 }],
    [
      { mode: "remote", remoteAddress: "0.0.0.0" },
      "client",
      { on: "host", address: "0.0.0.0", port: 8080 },
    ],
  ] as const)("%o on the %s", (tunnel, place, expected) => {
    expect(webListener(row(tunnel, place), hosts)).toMatchObject(expected);
  });

  it("is nowhere for SOCKS or a socket", () => {
    expect(webListener(row({ mode: "dynamic" }), hosts)).toBeNull();
    expect(webListener(row({ listenSocket: "/a.sock" }), hosts)).toBeNull();
    expect(webListener(row({ targetSocket: "/a.sock" }), hosts)).toBeNull();
  });
});

describe("the address a browser can use", () => {
  const at = (on: WebListener["on"], address: string): WebListener => ({
    on,
    address,
    host: web,
    port: 8080,
  });
  it.each([
    [at("computer", "127.0.0.1"), "x", "http://localhost:8080/"],
    [at("computer", "192.168.1.4"), "x", "http://192.168.1.4:8080/"],
    [at("server", "0.0.0.0"), "termix.lan", "http://termix.lan:8080/"],
    [at("server", "127.0.0.1"), "termix.lan", null],
    [at("server", "127.0.0.1"), "localhost", "http://localhost:8080/"],
    [at("server", "fd00::2"), "termix.lan", "http://[fd00::2]:8080/"],
    [at("host", "0.0.0.0"), "x", "http://10.0.0.5:8080/"],
    [at("host", "localhost"), "x", null],
  ])("%o seen from %s", (listener, server, url) => {
    expect(directWebUrl(listener, "http", server)).toBe(url);
  });
});

describe("socket ends in the form", () => {
  it("never offers the Termix server's own sockets", () => {
    const draft = newDraft("server", "1");
    expect(socketEnds(draft, "1", hosts)).toEqual({
      listen: false,
      send: true,
    });
    expect(socketEnds({ ...draft, mode: "remote" }, "1", hosts)).toEqual({
      listen: true,
      send: false,
    });
    expect(socketEnds({ ...draft, sendHost: "db" }, "1", hosts)).toEqual({
      listen: true,
      send: true,
    });
    expect(draftProblem({ ...draft, listenSocket: "/a.sock" }, hosts)).toBe(
      "screen.socketNotOnServer",
    );
    expect(socketEnds(newDraft("client", "1"), "1", hosts)).toEqual({
      listen: true,
      send: true,
    });
  });

  it("saves a socket in place of its port and reads it back", () => {
    const draft = {
      ...newDraft("server", "1"),
      sendSocket: "/var/run/docker.sock",
    };
    expect(draftProblem(draft, hosts)).toBeNull();
    expect(draftProblem({ ...draft, sendSocket: "x" }, hosts)).toBe(
      "screen.invalidSocket",
    );
    const tunnel = tunnelFrom(draft, null, web);
    expect(tunnel).toMatchObject({
      targetSocket: "/var/run/docker.sock",
      endpointPort: 0,
    });
    expect(tunnel).not.toHaveProperty("listenSocket");
    expect(draftFrom(row(tunnel)).sendSocket).toBe("/var/run/docker.sock");
    expect(tunnelEnds(row(tunnel), hosts).to).toBe("/var/run/docker.sock");

    // Changing back to a port drops the path.
    const back = tunnelFrom(
      { ...draft, sendSocket: null, sendPort: "80" },
      tunnel,
      web,
    );
    expect(back).not.toHaveProperty("targetSocket");
  });

  it("keeps a desktop socket's port at 0", () => {
    const draft = { ...newDraft("client", "1"), listenSocket: "docker.sock" };
    const tunnel = tunnelFrom(draft, null, web);
    expect(tunnel).toMatchObject({
      listenSocket: "docker.sock",
      sourcePort: 0,
    });
    expect(normalizeClientTunnel(tunnel as never).sourcePort).toBe(0);
  });
});
