import { describe, expect, it } from "vitest";
import { jumpChains } from "../../../hosts/import/jump-chains.js";
import {
  parseJumpList,
  parseSshConfig,
  proxyCommandHops,
  proxyCommandProxy,
} from "../../../hosts/import/ssh-config.js";

const lines = (...all: string[]) => all.join("\n");

describe("parseSshConfig", () => {
  it("reads quoted values, = and trailing comments", () => {
    const config = lines(
      'Host "web"',
      '\tHostName="example.org"',
      "  User = deploy # the deploy user",
      '  Port "2222"',
      '  IdentityFile "~/.ssh/my key"',
      "  ForwardAgent yes",
      "  ServerAliveInterval 30",
      "  ServerAliveCountMax 4",
    );
    expect(parseSshConfig(config).hosts).toEqual([
      {
        name: "web",
        aliases: [],
        hostname: "example.org",
        user: "deploy",
        port: 2222,
        identityFile: "~/.ssh/my key",
        forwardAgent: true,
        serverAliveInterval: 30,
        serverAliveCountMax: 4,
        hops: [],
      },
    ]);
  });

  it("applies Host *, patterns and Match all with the first value winning", () => {
    const config = lines(
      "User fallback",
      "Host web web.internal !blocked",
      "  HostName %h.example.com",
      "Host db",
      "  HostName 10.0.0.2",
      "  Port 5022",
      "Host d?",
      "  Port 9999",
      "Match all",
      "  ForwardAgent yes",
      "Host *",
      "  User ignored",
      "  ServerAliveInterval 60",
    );
    const { hosts } = parseSshConfig(config);
    // %h makes the two names two different hosts.
    expect(hosts.map((host) => host.hostname)).toEqual([
      "web.example.com",
      "web.internal.example.com",
      "10.0.0.2",
    ]);
    expect(hosts[2]).toMatchObject({
      user: "fallback",
      port: 5022,
      forwardAgent: true,
      serverAliveInterval: 60,
    });
  });

  it("keeps one host for several names that resolve the same", () => {
    const config = lines("Host web www *.lan", "  HostName 10.0.0.5");
    expect(parseSshConfig(config).hosts).toMatchObject([
      { name: "web", aliases: ["www"] },
    ]);
  });

  it("lists conditional Match blocks, missing includes and hosts with no address", () => {
    const config = lines(
      "Include ~/.ssh/config.d/*.conf",
      "Host web",
      "  HostName 10.0.0.1",
      'Match host web exec "true"',
      "  User root",
      "Host github.com",
      "  IdentityFile ~/.ssh/github",
    );
    const parsed = parseSshConfig(config);
    expect(parsed.hosts).toHaveLength(1);
    expect(parsed.hosts[0].user).toBeUndefined();
    expect(parsed.warnings).toEqual([
      { name: "~/.ssh/config.d/*.conf", code: "include" },
      { name: 'Match host web exec "true"', code: "match" },
      { name: "github.com", code: "noHostName" },
    ]);
  });

  it("reads an Include that was picked with it", () => {
    const main = lines("Include conf.d/*", "Host a", "  HostName 10.0.0.1");
    const parsed = parseSshConfig(main, [
      { name: "ssh/config", content: main },
      { name: "ssh/conf.d/work", content: "Host b\n  HostName 10.0.0.2" },
    ]);
    expect(parsed.hosts.map((host) => host.name)).toEqual(["b", "a"]);
    expect(parsed.warnings).toEqual([]);
  });

  it("turns ssh -W and nc ProxyCommands into jumps and lists the others", () => {
    const config = lines(
      "Host one",
      "  HostName 10.0.0.1",
      "  ProxyCommand ssh -W %h:%p jump",
      "Host two",
      "  HostName 10.0.0.2",
      "  ProxyCommand ssh jump nc %h %p",
      "Host three",
      "  HostName 10.0.0.3",
      "  ProxyCommand cloudflared access ssh --hostname %h",
      "Host jump",
      "  HostName 192.0.2.1",
      "  User ops",
    );
    const parsed = parseSshConfig(config);
    expect(parsed.hosts.map((host) => host.hops)).toEqual([[3], [3], [], []]);
    expect(parsed.warnings).toEqual([
      {
        name: "three",
        code: "proxyCommand",
        detail: "ProxyCommand cloudflared access ssh --hostname %h",
      },
    ]);
  });

  it("uses whichever of ProxyJump and ProxyCommand comes first", () => {
    const config = lines(
      "Host web",
      "  HostName 10.0.0.1",
      "  ProxyJump none",
      "  ProxyCommand ssh -W %h:%p jump",
      "Host *",
      "  ProxyJump edge",
    );
    const parsed = parseSshConfig(config);
    expect(parsed.hosts).toMatchObject([{ name: "web", hops: [] }]);
  });

  it("adds jump hosts the file does not declare, with their own jumps", () => {
    const config = lines(
      "Host web",
      "  HostName 10.0.0.1",
      "  ProxyJump ops@inner:2200",
      "Host inner",
      "  User other",
      "  ProxyJump edge.example.com",
    );
    const parsed = parseSshConfig(config);
    expect(parsed.hosts).toMatchObject([
      { name: "web", hops: [1] },
      {
        name: "inner",
        hostname: "inner",
        user: "ops",
        port: 2200,
        implied: true,
        hops: [2],
      },
      { name: "edge.example.com", implied: true, hops: [] },
    ]);
    // Used as a jump, so it is not listed as left out.
    expect(parsed.warnings).toEqual([]);
  });

  it("does not make a host jump through itself for a global ProxyJump", () => {
    const config = lines(
      "Host bastion",
      "  HostName 192.0.2.1",
      "Host web",
      "  HostName 10.0.0.1",
      "Host *",
      "  ProxyJump bastion",
    );
    const { hosts } = parseSshConfig(config);
    expect(jumpChains(hosts.map((host) => host.hops))).toEqual({
      chains: [[], [0]],
      cycles: new Set(),
    });
  });

  it("returns nothing for an empty file", () => {
    expect(parseSshConfig("  \n\n# only a comment").hosts).toEqual([]);
  });
});

describe("proxyCommandHops", () => {
  it.each([
    ["ssh -W %h:%p jump", [{ host: "jump" }]],
    ["ssh -q -W [%h]:%p jump", [{ host: "jump" }]],
    ["ssh jump -W %h:%p", [{ host: "jump" }]],
    ["exec /usr/bin/ssh jump nc %h %p", [{ host: "jump" }]],
    ['ssh jump "nc -w 10 %h %p"', [{ host: "jump" }]],
    ["ssh.exe -qW %h:%p me@jump", [{ host: "jump", user: "me" }]],
    [
      "ssh -i ~/.ssh/j -l me -p 2200 -o StrictHostKeyChecking=no -W %h:%p jump",
      [
        {
          host: "jump",
          user: "me",
          port: 2200,
          identityFile: "~/.ssh/j",
        },
      ],
    ],
    ["ssh -J first -W %h:%p second", [{ host: "first" }, { host: "second" }]],
    ["none", []],
  ])("reads %s", (command, hops) => {
    expect(proxyCommandHops(command)).toEqual(hops);
  });

  it.each([
    "corkscrew proxy 8080 %h %p",
    "ssh jump",
    "ssh -W %h:22 jump",
    "ssh jump nc %h %p; rm -rf /",
    "ssh -W %h:%p $(cat jump)",
    "ssh -W %h:%p jump | tee log",
    "ssh -o ProxyCommand=evil -W %h:%p jump",
    "ssh -F other -W %h:%p jump",
    "ssh -W %h:%p %r@jump",
    "ssh jump socat - TCP:%h:%p",
    "sh -c 'ssh -W %h:%p jump'",
  ])("leaves %s alone", (command) => {
    expect(proxyCommandHops(command)).toBeNull();
  });
});

describe("parseJumpList", () => {
  it("reads hops, URIs and IPv6", () => {
    expect(parseJumpList("a,me@b:22,ssh://c@d:2,[::1]:23,fe80::1")).toEqual([
      { host: "a" },
      { host: "b", user: "me", port: 22 },
      { host: "d", user: "c", port: 2 },
      { host: "::1", port: 23 },
      { host: "fe80::1" },
    ]);
    expect(parseJumpList("%r@x")).toBeNull();
    expect(parseJumpList("a:b")).toBeNull();
  });
});

describe("proxyCommandProxy", () => {
  const at = (type: string, port = 1080) => ({ type, host: "p.lan", port });

  it("reads the usual ways to go through a proxy", () => {
    expect(proxyCommandProxy("nc -x p.lan:1080 %h %p")).toEqual(at("socks5"));
    expect(proxyCommandProxy("/usr/bin/nc -X 4 -x p.lan:1080 %h %p")).toEqual(
      at("socks4"),
    );
    expect(
      proxyCommandProxy("exec nc -X connect -x p.lan:1080 -P me %h %p"),
    ).toEqual({ ...at("http"), username: "me" });
    expect(
      proxyCommandProxy(
        "ncat --proxy p.lan:1080 --proxy-type socks5 --proxy-auth me:pw %h %p",
      ),
    ).toEqual({ ...at("socks5"), username: "me", password: "pw" });
    expect(proxyCommandProxy("connect-proxy -S me@p.lan:1080 %h %p")).toEqual({
      ...at("socks5"),
      username: "me",
    });
    expect(
      proxyCommandProxy('"C:\\Git\\connect.exe" -H p.lan:8080 %h %p'),
    ).toEqual(at("http", 8080));
    expect(proxyCommandProxy("corkscrew p.lan 8080 %h %p")).toEqual(
      at("http", 8080),
    );
    expect(proxyCommandProxy("nc -x [::1]:9050 %h %p")).toEqual({
      type: "socks5",
      host: "::1",
      port: 9050,
    });
  });

  it("leaves anything else alone", () => {
    for (const command of [
      "nc %h %p",
      "nc -x p.lan %h %p",
      "nc -x p.lan:99999 %h %p",
      "nc -v -x p.lan:1080 %h %p",
      "nc -x p.lan:1080 other 22",
      "nc -x $PROXY:1080 %h %p",
      "nc -x p.lan:1080 %h %p; rm x",
      "corkscrew p.lan 8080 ~/.auth %h %p",
      "cloudflared access ssh --hostname %h",
      "constructor %h %p",
    ]) {
      expect(proxyCommandProxy(command), command).toBeNull();
    }
  });

  it("is kept on the host instead of a warning", () => {
    const { hosts, warnings } = parseSshConfig(
      lines(
        "Host web",
        "  HostName 10.0.0.9",
        "  ProxyCommand nc -X 5 -x p.lan:1080 %h %p",
      ),
    );
    expect(hosts[0]).toMatchObject({ proxy: at("socks5"), hops: [] });
    expect(warnings).toEqual([]);
  });
});

describe("parseSshConfig on a large or odd file", () => {
  const byName = (content: string, name: string) =>
    parseSshConfig(content).hosts.find((host) => host.name === name);

  it("answers at once whatever the patterns are", () => {
    const names = Array.from({ length: 20_000 }, (_, i) => `h${i}`);
    const config = lines(
      `Host ${names.join(" ")}`,
      "  HostName x",
      `Host ${"a".repeat(40)}`,
      "  HostName y",
      `Host ${"*a".repeat(8)}*b`,
      "  User u",
    );
    const started = performance.now();

    const { hosts } = parseSshConfig(config);

    expect(hosts.map((host) => host.hostname)).toEqual(["x", "y"]);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("applies wildcard and negated blocks in file order", () => {
    const config = lines(
      "Host web db",
      "  HostName %h.lan",
      "Host w?b* !db",
      "  User first",
      "Host *",
      "  User second",
      "  Port 2200",
    );
    expect(byName(config, "web")).toMatchObject({ user: "first", port: 2200 });
    expect(byName(config, "db")).toMatchObject({ user: "second" });
  });
});

describe("jumpChains", () => {
  it("drops jumps that lead back to the host", () => {
    expect(jumpChains([[1], [0]])).toEqual({
      chains: [[1], []],
      cycles: new Set([1]),
    });
    const later = jumpChains([[1, 2], [], [0]]);
    expect(later.chains.some((chain) => chain.length === 0)).toBe(true);
    expect(later.cycles.size).toBeGreaterThan(0);
  });
});
