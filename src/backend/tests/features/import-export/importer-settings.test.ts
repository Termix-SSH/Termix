import { describe, expect, it } from "vitest";
import {
  parseAuto,
  toTermixRow,
} from "../../../features/import-export/importers/index.js";
import type { AppFormat } from "../../../features/import-export/importers/types.js";
import {
  portForward,
  sshForward,
  tunnelSettings,
} from "../../../hosts/import/port-forwards.js";

/* The settings beyond host, port and user that each format can carry. */

const lines = (...all: string[]) => all.join("\r\n");

function read(format: AppFormat, content: string, name = "file") {
  const parsed = parseAuto([{ name, content }], null);
  expect(parsed.format).toBe(format);
  const host = (wanted: string) =>
    parsed.hosts.find((entry) => entry.name === wanted)!;
  return { ...parsed, host };
}

const local = (port: number, host: string, hostPort: number) => ({
  mode: "local",
  port,
  host,
  hostPort,
});
const remote = (port: number, host: string, hostPort: number) => ({
  mode: "remote",
  port,
  host,
  hostPort,
});
const dynamic = (port: number) => ({ mode: "dynamic", port });

describe("port forwards", () => {
  it("reads addresses, IPv6 and the dynamic kind", () => {
    expect(sshForward("local", "127.0.0.1:8080:[::1]:80")).toMatchObject(
      local(8080, "::1", 80),
    );
    expect(sshForward("remote", "9000:db:5432")).toMatchObject(
      remote(9000, "db", 5432),
    );
    expect(sshForward("dynamic", "1080")).toMatchObject(dynamic(1080));
    expect(portForward("local", "8080", "db/5432")).toMatchObject(
      local(8080, "db", 5432),
    );
  });

  it("gives nothing for what it can't read", () => {
    expect(sshForward("local", "/tmp/a.sock:/tmp/b.sock")).toBeNull();
    expect(portForward("local", "0", "db:5432")).toBeNull();
    expect(portForward("local", "8080", "db")).toBeNull();
  });

  it("becomes tunnels of the host that don't start by themselves", () => {
    const settings = tunnelSettings([
      { mode: "local", port: 8080, host: "intranet", hostPort: 80 },
      { mode: "remote", port: 9000, host: "localhost", hostPort: 3000 },
      { mode: "dynamic", port: 1080 },
    ]);
    expect(settings.enableTunnel).toBe(true);
    expect(settings.tunnelConnections).toMatchObject([
      {
        mode: "local",
        sourcePort: 8080,
        endpointHost: "intranet",
        endpointPort: 80,
        autoStart: false,
      },
      {
        mode: "remote",
        tunnelType: "remote",
        sourcePort: 9000,
        bindHost: "localhost",
        endpointPort: 3000,
      },
      { mode: "dynamic", sourcePort: 1080, endpointHost: "" },
    ]);
  });
});

describe("a host with a proxy, a color and tunnels", () => {
  const base = {
    name: "a",
    ip: "h",
    port: 22,
    username: "u",
    folder: [],
    tags: [],
    notes: "",
    connectionType: "ssh" as const,
  };

  it("keeps a SOCKS5 proxy in its own fields", () => {
    const row = toTermixRow(
      {
        ...base,
        color: "#ff0000",
        tunnels: [{ mode: "dynamic", port: 1080 }],
        proxy: {
          type: "socks5",
          host: "p",
          port: 1080,
          username: "me",
          password: "secret",
        },
      },
      "root",
    );
    expect(row).toMatchObject({
      color: "#ff0000",
      useSocks5: true,
      socks5Host: "p",
      socks5Port: 1080,
      socks5Username: "me",
      socks5Password: "secret",
      pluginSettings: { tunnels: { enableTunnel: true } },
    });
  });

  it("puts an HTTP or SOCKS4 proxy in the chain", () => {
    for (const [type, saved] of [
      ["http", "http"],
      ["socks4", 4],
    ] as const) {
      const row = toTermixRow(
        { ...base, proxy: { type, host: "p", port: 3128 } },
        "root",
      );
      expect(row.socks5ProxyChain).toEqual([
        { host: "p", port: 3128, type: saved },
      ]);
    }
  });
});

describe("SSH config", () => {
  const parsed = read(
    "sshconfig",
    lines(
      "Host bastion",
      "  HostName bastion.example",
      "  User jump",
      "",
      "Host web",
      "  HostName 10.0.0.2",
      "  User deploy",
      "  ProxyJump bastion",
      "  LocalForward 8080 intranet:80",
      "  LocalForward 8443 intranet:443",
      "  RemoteForward 9000 localhost:3000",
      "  DynamicForward 1080",
      "  LocalForward /tmp/a.sock /tmp/b.sock",
      "",
      "Host behind",
      "  HostName 10.0.0.3",
      "  ProxyCommand nc -X 5 -x proxy.example:1080 %h %p",
    ),
    "config",
  );

  it("takes a ProxyCommand that goes through a proxy", () => {
    expect(parsed.host("behind").proxy).toEqual({
      type: "socks5",
      host: "proxy.example",
      port: 1080,
    });
    expect(parsed.warnings).not.toContainEqual(
      expect.objectContaining({ name: "behind" }),
    );
  });

  it("takes the port forwards and says what it could not read", () => {
    expect(parsed.host("web").tunnels).toMatchObject([
      local(8080, "intranet", 80),
      local(8443, "intranet", 443),
      remote(9000, "localhost", 3000),
      dynamic(1080),
    ]);
    expect(parsed.host("web").hops).toEqual([
      parsed.hosts.indexOf(parsed.host("bastion")),
    ]);
    expect(parsed.warnings).toContainEqual(
      expect.objectContaining({ name: "web", code: "notTaken" }),
    );
  });
});

describe("PuTTY", () => {
  const session = (name: string, ...values: string[]) => [
    `[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\${name}]`,
    ...values,
    "",
  ];
  const content = lines(
    "Windows Registry Editor Version 5.00",
    "",
    ...session(
      "web%20server",
      '"HostName"="10.0.0.2"',
      '"UserName"="deploy"',
      '"Protocol"="ssh"',
      '"PublicKeyFile"="C:\\\\keys\\\\web.ppk"',
      '"PingInterval"=dword:00000001',
      '"PingIntervalSecs"=dword:0000001e',
      '"AgentFwd"=dword:00000001',
      '"ProxyMethod"=dword:00000002',
      '"ProxyHost"="proxy.example"',
      '"ProxyPort"=dword:00000438',
      '"ProxyUsername"="me"',
      '"ProxyPassword"="secret"',
      '"PortForwardings"="L8080=intranet:80,4R9000=localhost:3000,D1080"',
      '"RemoteCommand"="tmux attach"',
    ),
    ...session(
      "db",
      '"HostName"="10.0.0.3"',
      '"Protocol"="ssh"',
      '"ProxyMethod"=dword:00000006',
      '"ProxyHost"="web server"',
    ),
  );
  const parsed = read("putty", content, "putty.reg");

  it("takes proxy, forwards, keepalive and the agent", () => {
    expect(parsed.host("web server")).toMatchObject({
      keyPath: "C:\\keys\\web.ppk",
      notes: "Key: C:\\keys\\web.ppk",
      sshOptions: { agentForwarding: true, keepaliveInterval: 90 },
      proxy: {
        type: "socks5",
        host: "proxy.example",
        port: 1080,
        username: "me",
        password: "secret",
      },
      tunnels: [
        local(8080, "intranet", 80),
        remote(9000, "localhost", 3000),
        dynamic(1080),
      ],
    });
    expect(parsed.warnings).toContainEqual({
      name: "web server",
      code: "notTaken",
      detail: "Remote command",
    });
  });

  it("jumps through the saved session an SSH proxy names", () => {
    expect(parsed.host("db").hops).toEqual([0]);
    expect(parsed.hosts).toHaveLength(2);
  });
});

describe("SecureCRT", () => {
  const ini = lines(
    'S:"Protocol Name"=SSH2',
    'S:"Hostname"=10.0.0.2',
    'S:"Username"=deploy',
    'D:"[SSH2] Port"=000008ae',
    'S:"Identity Filename V2"=C:\\keys\\web.pem::rawkey',
    'D:"Enable Agent Forwarding"=00000001',
    'S:"Firewall Name"=Session:Prod/bastion',
    'Z:"Description"=00000002',
    " Büro server",
    " second line",
    'Z:"Port Forward Table V2"=00000002',
    " web|8080|0|intranet|80||",
    " proxy|127.0.0.1:1080|0|socks,|0||",
    'Z:"Reverse Forward Table V2"=00000000',
  );
  const jump = lines('S:"Protocol Name"=SSH2', 'S:"Hostname"=bastion.example');
  const parsed = parseAuto(
    [
      { name: "Sessions/Prod/web.ini", content: ini },
      { name: "Sessions/Prod/bastion.ini", content: jump },
    ],
    null,
  );
  const web = parsed.hosts[0];

  it("takes key, forwards, description and the jump session", () => {
    expect(web).toMatchObject({
      port: 2222,
      folder: ["Prod"],
      keyPath: "C:\\keys\\web.pem",
      notes: "Büro server\nsecond line\nKey: C:\\keys\\web.pem",
      sshOptions: { agentForwarding: true },
      hops: [1],
      tunnels: [local(8080, "intranet", 80), dynamic(1080)],
    });
  });

  it("reads the same from the XML export", () => {
    const xml = `<?xml version="1.0"?>
<VanDyke version="3.0">
 <key name="Sessions">
  <key name="web">
   <string name="Protocol Name">SSH2</string>
   <string name="Hostname">10.0.0.2</string>
   <array name="Port Forward Table V2"><string>web|8080|0|intranet|80||</string></array>
   <array name="Reverse Forward Table V2"><string>back|9000|0|localhost|3000||</string></array>
   <string name="Firewall Name">Office proxy</string>
  </key>
 </key>
</VanDyke>`;
    const out = read("securecrt", xml, "sessions.xml");
    expect(out.host("web").tunnels).toMatchObject([
      local(8080, "intranet", 80),
    ]);
    expect(out.warnings).toContainEqual({
      name: "web",
      code: "notTaken",
      detail: "Firewall Office proxy, Reverse port forwarding",
    });
  });
});

describe("MobaXterm", () => {
  const settings = (type: string, values: Record<number, string>) => {
    const fields = Array.from({ length: 36 }, () => "");
    fields[0] = type;
    for (const [at, value] of Object.entries(values)) {
      fields[Number(at)] = value;
    }
    return fields.join("%");
  };
  const line = (
    name: string,
    type: string,
    values: Record<number, string>,
    comment = "",
    color = "-1",
  ) =>
    `${name}=#109#${settings(type, values)}#MobaFont%10#0#${comment}#${color}`;
  const parsed = read(
    "mobaxterm",
    lines(
      "[Bookmarks]",
      "SubRep=Lab",
      "ImgNum=42",
      line(
        "web",
        "0",
        {
          1: "10.0.0.2",
          2: "22",
          3: "deploy",
          7: "htop",
          19: "2",
          20: "proxy.example",
          21: "1080",
          22: "me",
          34: "-1",
        },
        "Büro__PTVIRG__ rack 2",
        "255",
      ),
      line("db", "0", {
        1: "10.0.0.3",
        19: "6",
        20: "bastion.example",
        21: "2222",
        22: "jump",
      }),
      line("dc", "4", {
        1: "10.0.0.20",
        2: "3389",
        3: "admin",
        16: "2",
        20: "gw.example",
        31: "0,-1,,CORP__PIPE__ops,,2",
      }),
    ),
    "sessions.mxtsessions",
  );

  it("takes proxy, color, comment and agent forwarding", () => {
    expect(parsed.host("web")).toMatchObject({
      folder: ["Lab"],
      notes: "Büro; rack 2",
      color: "#ff0000",
      sshOptions: { agentForwarding: true },
      proxy: {
        type: "socks5",
        host: "proxy.example",
        port: 1080,
        username: "me",
      },
    });
    expect(parsed.warnings).toContainEqual({
      name: "web",
      code: "notTaken",
      detail: "Execute command",
    });
  });

  it("makes an SSH forwarding proxy a jump host", () => {
    expect(parsed.hosts[parsed.host("db").hops![0]]).toMatchObject({
      ip: "bastion.example",
      port: 2222,
      username: "jump",
      implied: true,
    });
  });

  it("takes the sound and the RD Gateway of an RDP session", () => {
    expect(parsed.host("dc").guacamoleConfig).toMatchObject({
      "disable-audio": true,
      "server-audio": true,
      "gateway-hostname": "gw.example",
    });
  });
});

describe("mRemoteNG", () => {
  const node = (name: string, extra: string) =>
    `<Node Name="${name}" Type="Connection" Hostname="${name}.example" ${extra}/>`;
  const parsed = read(
    "mremoteng",
    `<?xml version="1.0" encoding="utf-8"?>
<mrng:Connections xmlns:mrng="http://mremoteng.org" Name="Connections" ConfVersion="2.6">
  ${node("bastion", 'Protocol="SSH2" Port="22"')}
  ${node("web", 'Protocol="SSH2" Port="22" SSHTunnelConnectionName="bastion" OpeningCommand="uptime" Descr="rack 2"')}
  ${node("dc", 'Protocol="RDP" Port="3389" RedirectSound="BringToThisComputer" RedirectAudioCapture="true" StartProgram="calc.exe"')}
  ${node("quiet", 'Protocol="RDP" Port="3389" RedirectSound="DoNotPlay"')}
</mrng:Connections>`,
    "confCons.xml",
  );

  it("takes sound, microphone and the start program", () => {
    expect(parsed.host("dc").guacamoleConfig).toEqual({
      "disable-audio": false,
      microphone: true,
      "initial-program": "calc.exe",
    });
    expect(parsed.host("quiet").guacamoleConfig).toEqual({
      "disable-audio": true,
    });
  });

  it("jumps through the SSH tunnel connection", () => {
    expect(parsed.host("web")).toMatchObject({ hops: [0], notes: "rack 2" });
    expect(parsed.warnings).toContainEqual({
      name: "web",
      code: "notTaken",
      detail: "Opening command",
    });
  });
});

describe("Royal TS", () => {
  const parsed = read(
    "royalts",
    `<?xml version="1.0" encoding="utf-8"?>
<RTSZDocument>
  <RoyalDocument><ID>doc</ID><Name>Lab</Name></RoyalDocument>
  <RoyalRDSConnection><ID>r1</ID><ParentID>doc</ParentID><Name>dc</Name><URI>dc.example</URI>
    <Description>rack 2</Description>
    <Notes>&lt;p&gt;Call &lt;b&gt;ops&lt;/b&gt; first&lt;/p&gt;</Notes>
    <AudioRedirectionMode>1</AudioRedirectionMode></RoyalRDSConnection>
</RTSZDocument>`,
    "lab.rtsz",
  );

  it("takes the notes as text and the sound", () => {
    expect(parsed.host("dc").notes).toContain("rack 2");
    expect(parsed.host("dc").notes).toContain("Call ops first");
    expect(parsed.host("dc").guacamoleConfig).toMatchObject({
      "disable-audio": true,
      "server-audio": true,
    });
  });
});

describe("Tabby", () => {
  const parsed = read(
    "tabby",
    [
      "version: 8",
      "profiles:",
      "  - type: ssh",
      "    name: web",
      "    color: '#ff8800'",
      "    options:",
      "      host: 10.0.0.2",
      "      socksProxyHost: proxy.example",
      "      socksProxyPort: 9050",
      "      forwardedPorts:",
      "        - type: Local",
      "          host: 127.0.0.1",
      "          port: 8080",
      "          targetAddress: intranet",
      "          targetPort: 80",
      "        - type: Dynamic",
      "          host: 127.0.0.1",
      "          port: 1080",
      "      scripts:",
      "        - expect: '$'",
      "          send: top",
      "  - type: ssh",
      "    name: db",
      "    options:",
      "      host: 10.0.0.3",
      "      httpProxyHost: web.example",
      "      httpProxyPort: 3128",
    ].join("\n"),
    "config.yaml",
  );

  it("takes color, proxies and forwards", () => {
    expect(parsed.host("web")).toMatchObject({
      color: "#ff8800",
      proxy: { type: "socks5", host: "proxy.example", port: 9050 },
      tunnels: [local(8080, "intranet", 80), dynamic(1080)],
    });
    expect(parsed.host("db").proxy).toEqual({
      type: "http",
      host: "web.example",
      port: 3128,
    });
    expect(parsed.warnings).toContainEqual({
      name: "web",
      code: "notTaken",
      detail: "Login scripts",
    });
  });
});

describe("Asbru", () => {
  const parsed = read(
    "asbru",
    [
      "---",
      "__PAC__EXPORTED__:",
      "  children:",
      "    a: 1",
      "defaults:",
      "  proxy: Jump",
      "  jump ip: bastion.example",
      "  jump port: 2222",
      "  jump user: jump",
      "a:",
      "  _is_group: 0",
      "  name: web",
      "  method: SSH",
      "  ip: 10.0.0.2",
      "  port: 22",
      "  use proxy: 0",
      "  options: ' -L 8080:intranet:80 -R9000:localhost:3000 -D 1080'",
      "b:",
      "  _is_group: 0",
      "  name: db",
      "  method: SSH",
      "  ip: 10.0.0.3",
      "  port: 22",
      "  use proxy: 1",
      "  proxy ip: proxy.example",
      "  proxy port: 1085",
      "  proxy user: me",
    ].join("\n"),
    "asbru.yml",
  );

  it("takes the global jump server and the forwards", () => {
    expect(parsed.hosts[parsed.host("web").hops![0]]).toMatchObject({
      ip: "bastion.example",
      port: 2222,
      username: "jump",
    });
    expect(parsed.host("web").tunnels).toMatchObject([
      local(8080, "intranet", 80),
      remote(9000, "localhost", 3000),
      dynamic(1080),
    ]);
  });

  it("takes a connection's own SOCKS proxy", () => {
    expect(parsed.host("db").proxy).toEqual({
      type: "socks5",
      host: "proxy.example",
      port: 1085,
      username: "me",
    });
    expect(parsed.host("db").hops).toBeUndefined();
  });
});

describe("Remmina", () => {
  const parsed = parseAuto(
    [
      {
        name: "dc.remmina",
        content: [
          "[remmina]",
          "name=dc",
          "protocol=RDP",
          "server=10.0.0.20",
          "group=Lab",
          "labels=prod,windows",
          "notes_text=Rack%202%0ACall%20first",
          "sound=remote",
          "microphone=sys:pulse",
          "exec=calc.exe",
          "postcommand=notify-send bye",
          "sharefolder=/home/me/share",
        ].join("\n"),
      },
      {
        name: "web.remmina",
        content: [
          "[remmina]",
          "name=web",
          "protocol=SSH",
          "server=10.0.0.2",
          "exec=tmux",
          "ssh_forward_x11=1",
        ].join("\n"),
      },
    ],
    null,
  );

  it("takes labels, notes, sound and the start program", () => {
    expect(parsed.hosts[0]).toMatchObject({
      tags: ["prod", "windows"],
      notes: "Rack 2\nCall first",
      guacamoleConfig: {
        "disable-audio": true,
        "server-audio": true,
        microphone: true,
        "initial-program": "calc.exe",
      },
    });
    expect(parsed.warnings).toEqual([
      {
        name: "dc",
        code: "notTaken",
        detail: "Commands before and after, Shared folder",
      },
      {
        name: "web",
        code: "notTaken",
        detail: "Start-up program, X11 forwarding",
      },
    ]);
  });
});

describe(".rdp files", () => {
  const parsed = read(
    "rdp",
    lines(
      "full address:s:dc.example:3390",
      "username:s:CORP\\admin",
      "audiomode:i:2",
      "audiocapturemode:i:1",
      "password 51:b:01000000D08C9DDF",
    ),
    "dc.rdp",
  );

  it("takes sound and microphone, and says the password stays behind", () => {
    expect(parsed.host("dc").guacamoleConfig).toEqual({
      "disable-audio": true,
      microphone: true,
    });
    expect(parsed.warnings).toEqual([{ name: "dc", code: "password" }]);
  });
});

describe("XPipe", () => {
  const entry = (color: string) =>
    JSON.stringify({ name: "web", categoryUuid: "c", color });
  const store = JSON.stringify({ type: "ssh", host: "10.0.0.2", identity: {} });
  const parsed = parseAuto(
    [
      { name: "storage/stores/a/entry.json", content: entry("orange") },
      { name: "storage/stores/a/store.json", content: store },
    ],
    "xpipe",
  );

  it("takes the color of a connection", () => {
    expect(parsed.hosts[0].color).toBe("#cc6600");
  });
});
