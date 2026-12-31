import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderSshConfig } from "../../../hosts/import/ssh-config-export.js";
import { parseSshConfig } from "../../../hosts/import/ssh-config.js";

const row = (exportId: number, name: string, extra = {}) => ({
  exportId,
  connectionType: "ssh",
  enableSsh: true,
  name,
  ip: `10.0.0.${exportId}`,
  port: 22,
  username: "deploy",
  folder: "Default",
  authType: "password",
  password: "never-written",
  jumpHosts: null,
  ...extra,
});

const hasSsh = spawnSync("ssh", ["-V"]).status === 0;

/** What the real ssh client makes of one host of a config. */
function sshReads(config: string, alias: string): Map<string, string> {
  const dir = mkdtempSync(join(tmpdir(), "termix-ssh-config-"));
  try {
    const file = join(dir, "config");
    writeFileSync(file, config);
    const out = execFileSync("ssh", ["-G", "-F", file, alias]).toString();
    return new Map(
      out.split("\n").map((line) => {
        const space = line.indexOf(" ");
        return [line.slice(0, space), line.slice(space + 1)];
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const hosts = [
  row(1, "Edge Bastion", { port: 2200, folder: "Prod" }),
  row(2, "Middle", { jumpHosts: [{ hostId: 1 }], folder: "Prod" }),
  row(3, "web", {
    jumpHosts: [{ hostId: 1 }, { hostId: 2 }],
    authType: "key",
    key: "-----BEGIN OPENSSH PRIVATE KEY-----\r\nabc\r\n",
    username: "CORP\\web user",
    sshOptions: {
      agentForwarding: true,
      keepaliveInterval: 30,
      keepaliveCountMax: 4,
    },
  }),
  row(4, "windows", { connectionType: "rdp" }),
  row(5, "other"),
];

describe("renderSshConfig", () => {
  it("writes hosts with their jump hosts, folders as comments", () => {
    const { config, keys, count } = renderSshConfig(hosts, { hostIds: [3] });
    expect(count).toBe(3);
    expect(keys).toEqual([]);
    expect(config).toContain("# Folder: Prod");
    expect(config).toContain("Host Edge-Bastion");
    expect(config).toContain("ProxyJump Edge-Bastion,Middle");
    expect(config).toContain("IdentityFile ~/.ssh/termix/web");
    expect(config).not.toContain("never-written");
    expect(config).not.toContain("PRIVATE KEY-----");
    expect(config).not.toContain("Host other");
  });

  it("returns key files only when asked", () => {
    expect(renderSshConfig(hosts, { includeKeys: true }).keys).toEqual([
      {
        path: "termix/web",
        content: "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n",
      },
    ]);
  });

  it("reads back as the same hosts", () => {
    const { hosts: read, warnings } = parseSshConfig(
      renderSshConfig(hosts, { hostIds: [3] }).config,
    );
    expect(warnings).toEqual([]);
    const web = read.find((host) => host.name === "web")!;
    expect(web).toMatchObject({
      hostname: "10.0.0.3",
      user: "CORP\\web user",
      forwardAgent: true,
      serverAliveInterval: 30,
      serverAliveCountMax: 4,
    });
    expect(web.hops.map((hop) => read[hop].name)).toEqual([
      "Edge-Bastion",
      "Middle",
    ]);
  });

  it.runIf(hasSsh)("means the same to the ssh client", () => {
    const { config } = renderSshConfig(hosts);
    const web = sshReads(config, "web");
    expect(web.get("hostname")).toBe("10.0.0.3");
    expect(web.get("user")).toBe("CORP\\web user");
    expect(web.get("proxyjump")).toBe("Edge-Bastion,Middle");
    expect(web.get("forwardagent")).toBe("yes");
    expect(web.get("serveraliveinterval")).toBe("30");
    expect(sshReads(config, "Edge-Bastion").get("port")).toBe("2200");
  });

  it("lets no host name, address or user add a directive", () => {
    const bad = renderSshConfig([
      row(1, "a\n  ProxyCommand touch /tmp/pwned", {
        folder: "f\r\nHost *\r\n ProxyCommand evil",
      }),
      row(2, "*", { username: 'x"\n  LocalCommand evil' }),
      row(3, "b", { ip: "h\n  ProxyCommand evil" }),
      row(4, "c", { ip: "-oProxyCommand=evil", username: "${HOME}" }),
      row(5, "d", { username: "$(evil)", ip: "fe80::1%eth0" }),
      row(6, "e", { username: "-oProxyCommand=evil" }),
    ]);
    const directives = bad.config
      .split("\n")
      .filter((line) => line.trim() && !line.trim().startsWith("#"))
      .map((line) => line.trim().split(" ")[0]);
    expect(new Set(directives)).toEqual(
      new Set(["Host", "HostName", "Port", "User"]),
    );
    expect(bad.config).not.toMatch(/^Host \*/m);
    expect(bad.config).toContain("HostName fe80::1%%eth0");
    expect(bad.config).toContain("b was left out");
    expect(bad.config).not.toMatch(/User .*(evil|HOME)/);
  });

  it("gives every host a safe name of its own", () => {
    const { config } = renderSshConfig([
      row(1, "Web"),
      row(2, "web"),
      row(3, "-rf"),
      row(4, "con"),
      row(5, "Zürich büro"),
      row(6, "日本"),
      row(7, "x".repeat(200)),
    ]);
    const names = [...config.matchAll(/^Host (.+)$/gm)].map((m) => m[1]);
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(7);
    expect(names.map((name) => name.toLowerCase())).toEqual(
      expect.arrayContaining([
        "web",
        "web-2",
        "rf",
        "host-con",
        "zurich-buro",
        "host",
        "x".repeat(64),
      ]),
    );
  });

  it("sets no jump when it can't be written whole", () => {
    const outside = renderSshConfig([
      row(1, "a", { jumpHosts: [{ hostId: 99 }] }),
      row(2, "b", { jumpHosts: [{ hostId: 3 }] }),
      row(3, "c", { jumpHosts: [{ hostId: 2 }] }),
    ]).config;
    expect(outside).not.toContain("ProxyJump");
    expect(outside).toContain("not one of your SSH hosts");
    expect(outside).toContain("lead back");
  });
});
