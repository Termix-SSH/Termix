import { describe, expect, it } from "vitest";
import type { PluginHostRecord } from "@/app-api";
import {
  clientRows,
  clientTunnelProblem,
  isActive,
  serverRows,
  tunnelEnds,
  tunnelSentence,
  tunnelState,
  tunnelTitle,
} from "@/features/tunnels/tunnel-model";
import {
  draftFrom,
  draftProblem,
  newDraft,
  tunnelFrom,
} from "@/features/tunnels/tunnel-draft";
import { normalizeClientTunnel } from "@/features/tunnels/c2s-tunnel-config-utils";
import type { TunnelConnection } from "../../../../types/tunnels/types";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["tunnels"];

const web = {
  id: 7,
  name: "web",
  ip: "10.0.0.5",
  username: "root",
} as unknown as PluginHostRecord;
const db = {
  id: 9,
  name: "db",
  ip: "10.0.0.9",
  username: "root",
} as unknown as PluginHostRecord;
const hosts = [web, db];

const t = (key: string, values: Record<string, unknown> = {}) => {
  const text = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown>)?.[part],
      locales,
    );
  return String(text ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) =>
    String(values[name]),
  );
};

const server = (tunnel: Partial<TunnelConnection>) => ({
  place: "server" as const,
  host: web,
  hostId: 7,
  tunnel: {
    sourcePort: 8080,
    endpointPort: 5432,
    maxRetries: 3,
    retryInterval: 10,
    autoStart: false,
    ...tunnel,
  },
});

const sentence = (row: Parameters<typeof tunnelEnds>[0]) =>
  tunnelSentence(tunnelEnds(row, hosts), t);

describe("tunnel sentences", () => {
  it("says where a server local tunnel listens and goes", () => {
    expect(sentence(server({ mode: "local", endpointHost: "cache" }))).toBe(
      "127.0.0.1:8080 on the Termix server goes to cache:5432 through web.",
    );
  });

  it("goes to the host itself when the target is empty or localhost", () => {
    expect(sentence(server({ mode: "local", endpointHost: "localhost" }))).toBe(
      "127.0.0.1:8080 on the Termix server goes to 127.0.0.1:5432 on web.",
    );
  });

  it("listens on the host when the target is another saved host", () => {
    expect(
      sentence(
        server({ mode: "local", endpointHost: "db", bindHost: "0.0.0.0" }),
      ),
    ).toBe("0.0.0.0:8080 on web goes to 127.0.0.1:5432 on db.");
  });

  it("opens a port on the host for a remote tunnel", () => {
    expect(sentence(server({ mode: "remote", endpointHost: "" }))).toBe(
      "127.0.0.1:8080 on web goes to 127.0.0.1:5432 on the Termix server.",
    );
  });

  it("opens the port on the other host for a remote tunnel through it", () => {
    expect(sentence(server({ mode: "remote", endpointHost: "10.0.0.9" }))).toBe(
      "127.0.0.1:5432 on db goes to 127.0.0.1:8080 on web.",
    );
  });

  it("calls a dynamic tunnel a SOCKS proxy", () => {
    expect(sentence(server({ mode: "dynamic" }))).toBe(
      "127.0.0.1:8080 on the Termix server is a SOCKS proxy that goes out through web.",
    );
    expect(sentence(server({ mode: "dynamic", endpointHost: "db" }))).toBe(
      "127.0.0.1:8080 on web is a SOCKS proxy that goes out through db.",
    );
  });

  it("puts desktop tunnels on this computer", () => {
    const base = { place: "client" as const, host: web, hostId: 7 };
    const tunnel = normalizeClientTunnel({
      sourceHostId: 7,
      localAddress: "127.0.0.1",
      remoteAddress: "db.internal",
      sourcePort: 15432,
      endpointPort: 5432,
    });
    expect(sentence({ ...base, tunnel: { ...tunnel, mode: "local" } })).toBe(
      "127.0.0.1:15432 on this computer goes to db.internal:5432 through web.",
    );
    expect(sentence({ ...base, tunnel: { ...tunnel, mode: "remote" } })).toBe(
      "db.internal:15432 on web goes to 127.0.0.1:5432 on this computer.",
    );
    expect(sentence({ ...base, tunnel: { ...tunnel, mode: "dynamic" } })).toBe(
      "127.0.0.1:15432 on this computer is a SOCKS proxy that goes out through web.",
    );
  });

  it("titles a tunnel by its name, or by its ends", () => {
    const row = server({ mode: "local", endpointHost: "cache" });
    const ends = tunnelEnds(row, hosts);
    expect(tunnelTitle(row.tunnel, ends)).toBe("127.0.0.1:8080 > cache:5432");
    expect(tunnelTitle({ ...row.tunnel, displayName: " Cache " }, ends)).toBe(
      "Cache",
    );
  });
});

describe("tunnel states", () => {
  it("folds runtime states into five", () => {
    expect(tunnelState({ connected: true, status: "connected" })).toBe(
      "CONNECTED",
    );
    expect(tunnelState({ connected: false, status: "verifying" })).toBe(
      "CONNECTING",
    );
    expect(tunnelState({ connected: false, status: "retrying" })).toBe(
      "WAITING",
    );
    expect(tunnelState({ connected: false, status: "failed" })).toBe("ERROR");
    expect(tunnelState(undefined)).toBe("DISCONNECTED");
    expect(isActive("WAITING")).toBe(true);
    expect(isActive("ERROR")).toBe(false);
  });
});

describe("tunnel rows", () => {
  it("names server rows like the backend and finds a client tunnel's host", () => {
    const saved = new Map([[7, [server({ endpointHost: "db" }).tunnel]]]);
    expect(serverRows([web], saved)[0].key).toBe("7::0::web::8080::db::5432");
    const [row] = clientRows(
      [normalizeClientTunnel({ sourceHostId: 9, sourcePort: 1 })],
      hosts,
    );
    expect(row.host?.name).toBe("db");
    expect(row.key.startsWith("c2s::0::9::")).toBe(true);
  });
});

describe("desktop tunnel checks", () => {
  const ok = normalizeClientTunnel({
    sourceHostId: 7,
    sourcePort: 8080,
    endpointPort: 22,
  });

  it("accepts a good list", () => {
    expect(clientTunnelProblem([ok])).toBeNull();
  });

  it("needs a host, good ports and an IPv4 listen address", () => {
    expect(clientTunnelProblem([{ ...ok, sourceHostId: undefined }])?.key).toBe(
      "tunnels.endpointSshHostRequired",
    );
    expect(clientTunnelProblem([{ ...ok, sourcePort: 70000 }])?.key).toBe(
      "tunnels.invalidLocalPort",
    );
    expect(clientTunnelProblem([{ ...ok, localAddress: "host" }])?.key).toBe(
      "tunnels.invalidBindIp",
    );
  });

  it("refuses two tunnels that start at boot on the same port", () => {
    const boot = { ...ok, autoStart: true };
    expect(clientTunnelProblem([boot, boot])).toEqual({
      key: "tunnels.duplicateAutoStartBind",
      values: { bind: "127.0.0.1:8080" },
    });
  });
});

describe("tunnel form drafts", () => {
  it("keeps a remote server tunnel's fields when read and written back", () => {
    const row = server({
      scope: "s2s",
      mode: "remote",
      endpointHost: "db",
      bindHost: "0.0.0.0",
      targetHost: "10.1.1.1",
      autoStart: true,
    });
    const draft = draftFrom({ ...row, key: "k", index: 0 });
    expect(draft).toMatchObject({
      listenAddress: "db",
      listenPort: "8080",
      sendHost: "0.0.0.0",
      sendPort: "5432",
      autoStart: true,
    });
    expect(tunnelFrom(draft, row.tunnel, web)).toEqual({
      ...row.tunnel,
      tunnelType: "remote",
    });
  });

  it("writes a desktop tunnel with its host", () => {
    const draft = {
      ...newDraft("client", "9"),
      listenAddress: "127.0.0.1",
      sendHost: "db.internal",
      sendPort: "5432",
    };
    expect(tunnelFrom(draft, null, db)).toMatchObject({
      scope: "c2s",
      localAddress: "127.0.0.1",
      remoteAddress: "db.internal",
      sourceHostId: 9,
      sourceHostName: "db",
      endpointPort: 5432,
    });
  });

  it("says what to fix first", () => {
    expect(draftProblem(newDraft("server", "none"), hosts)).toBe(
      "screen.hostRequired",
    );
    expect(
      draftProblem({ ...newDraft("server", "7"), sendPort: "0" }, hosts),
    ).toBe("screen.invalidPort");
    expect(
      draftProblem(
        { ...newDraft("server", "7"), mode: "dynamic", sendPort: "" },
        hosts,
      ),
    ).toBeNull();
    expect(
      draftProblem(
        { ...newDraft("server", "7"), mode: "remote", listenAddress: "db" },
        hosts,
      ),
    ).toBeNull();
  });
});
