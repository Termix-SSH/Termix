import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  detectFormat,
  parseApp,
  parseAuto,
  toTermixRow,
} from "../../../features/import-export/importers/index.js";

const lines = (...all: string[]) => all.join("\n");
const KEY = "-----BEGIN OPENSSH PRIVATE KEY-----\nmade up\n";

/* Shaped like a document saved by Royal TS V5 to V7. */
const royal = `\uFEFF<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE RTSZDocument [<!ENTITY secret SYSTEM "file:///etc/passwd">]>
<RTSZDocument>
  <RoyalDocument><ID>doc</ID><Name>Lab document</Name></RoyalDocument>
  <RoyalTrash><ID>trash</ID><ParentID>doc</ParentID></RoyalTrash>
  <RoyalSSHConnection><ID>old</ID><ParentID>trash</ParentID><Name>gone</Name><URI>192.0.2.99</URI></RoyalSSHConnection>
  <RoyalFolder><ID>lab</ID><ParentID>doc</ParentID><Name>Lab</Name>
    <CredentialMode>2</CredentialMode><CredentialUsername>CORP\\admin</CredentialUsername>
    <CredentialPassword>encrypted</CredentialPassword></RoyalFolder>
  <RoyalFolder><ID>core</ID><ParentID>lab</ParentID><Name>Core</Name><CredentialFromParent>True</CredentialFromParent></RoyalFolder>
  <RoyalCredential><ID>cred</ID><ParentID>lab</ParentID><Name>Ops</Name><UserName>ops</UserName><PrivateKeyPath>C:\\keys\\ops.pem</PrivateKeyPath></RoyalCredential>
  <RoyalSecureGateway><ID>gw</ID><ParentID>lab</ParentID><Name>Gateway</Name><SecureGatewayHost>gw.example</SecureGatewayHost><SecureGatewayPort>2200</SecureGatewayPort><SecureGatewayCredentialID>cred</SecureGatewayCredentialID></RoyalSecureGateway>
  <RoyalSSHConnection><ID>s1</ID><ParentID>core</ParentID><Name>router</Name><URI>10.0.0.1</URI><Port>2222</Port>
    <CredentialMode>3</CredentialMode><CredentialId>cred</CredentialId>
    <SSHAllowAgentForwarding>True</SSHAllowAgentForwarding>
    <SecureGatewayID>gw</SecureGatewayID><SecureGatewayUsageMode>1</SecureGatewayUsageMode></RoyalSSHConnection>
  <RoyalSSHConnection><ID>s2</ID><ParentID>core</ParentID><Name>switch</Name><URI>10.0.0.2</URI><ConnectionType>telnet;Telnet</ConnectionType></RoyalSSHConnection>
  <RoyalRDSConnection><ID>r1</ID><ParentID>core</ParentID><Name>dc01</Name><URI>dc01.corp.example</URI><RDPPort>4859</RDPPort><CredentialFromParent>True</CredentialFromParent><Description>&secret;</Description></RoyalRDSConnection>
  <RoyalVNCConnection><ID>v1</ID><ParentID>lab</ParentID><Name>kvm</Name><URI>vnc://10.0.0.3/</URI><Port>5901</Port>
    <CredentialMode>4</CredentialMode><CredentialName>Ops</CredentialName>
    <SSHTunnelEnabled>True</SSHTunnelEnabled><SSHTunnelHost>me@tunnel.example:2022</SSHTunnelHost></RoyalVNCConnection>
  <RoyalWebConnection><ID>w1</ID><ParentID>lab</ParentID><Name>portal</Name><URI>https://portal.example</URI></RoyalWebConnection>
</RTSZDocument>`;

describe("Royal TS", () => {
  const parsed = parseAuto([{ name: "lab.rtsz", content: royal }], null);
  const host = (name: string) =>
    parsed.hosts.find((entry) => entry.name === name)!;

  it("reads folders, protocols, ports and users", () => {
    expect(parsed.format).toBe("royalts");
    expect(host("router")).toMatchObject({
      connectionType: "ssh",
      ip: "10.0.0.1",
      port: 2222,
      username: "ops",
      folder: ["Lab", "Core"],
      keyPath: "C:\\keys\\ops.pem",
      sshOptions: { agentForwarding: true },
    });
    expect(host("switch")).toMatchObject({
      connectionType: "telnet",
      port: 23,
    });
    expect(host("dc01")).toMatchObject({
      connectionType: "rdp",
      port: 4859,
      username: "admin",
      domain: "CORP",
    });
    expect(host("kvm")).toMatchObject({ connectionType: "vnc", port: 5901 });
    expect(host("gone")).toBeUndefined();
    expect(parsed.skipped).toEqual([
      { name: "portal", code: "protocol", detail: "Web" },
    ]);
  });

  it("adds the secure gateway and the VNC tunnel as jump hosts", () => {
    expect(parsed.hosts[host("router").hops![0]]).toMatchObject({
      name: "Gateway",
      ip: "gw.example",
      port: 2200,
      username: "ops",
      implied: true,
    });
    expect(parsed.hosts[host("kvm").hops![0]]).toMatchObject({
      ip: "tunnel.example",
      port: 2022,
      username: "me",
    });
  });

  it("says passwords and keys stay behind and reads no external entity", () => {
    expect(parsed.warnings).toContainEqual({ name: "dc01", code: "password" });
    expect(parsed.warnings).toContainEqual({
      name: "router",
      code: "keyFile",
      detail: "C:\\keys\\ops.pem",
    });
    expect(JSON.stringify(parsed)).not.toContain("root:");
    expect(toTermixRow(host("dc01"), "")).toMatchObject({
      rdpUser: "admin",
      rdpDomain: "CORP",
    });
  });

  describe("RD Gateway", () => {
    const read = (connection: string, rest = "") =>
      parseApp("royalts", [
        {
          name: "gw.rtsz",
          content: `<RTSZDocument>
  <RoyalFolder><ID>f</ID><Name>F</Name><GatewayUsageMethod>1</GatewayUsageMethod><GatewayHostName>folder.example</GatewayHostName><GatewayCredentialMode>1</GatewayCredentialMode></RoyalFolder>
  <RoyalCredential><ID>c</ID><Name>Edge</Name><UserName>EDGE\\gw</UserName><Password>x</Password></RoyalCredential>
  <RoyalRDSConnection><ID>r</ID><ParentID>f</ParentID><Name>pc</Name><URI>pc.example</URI>${connection}</RoyalRDSConnection>
  ${rest}</RTSZDocument>`,
        },
      ]);

    it("reads the connection's own gateway", () => {
      const out = read(
        "<GatewayUsageMethod>2</GatewayUsageMethod><GatewayHostName>gw.example:8443</GatewayHostName><GatewayUserName>EDGE\\me</GatewayUserName><GatewayPassword>x</GatewayPassword>",
      );
      expect(out.hosts[0].guacamoleConfig).toEqual({
        "gateway-hostname": "gw.example",
        "gateway-port": "8443",
        "gateway-username": "me",
        "gateway-domain": "EDGE",
      });
      expect(out.warnings).toEqual([{ name: "pc", code: "password" }]);
    });

    it("reads a shared gateway with its credential", () => {
      const out = read(
        "<GatewayMode>1</GatewayMode><RDSGatewayUsageMode>1</RDSGatewayUsageMode><RDSGatewayID>g</RDSGatewayID>",
        "<RoyalRDSGateway><ID>g</ID><Name>Shared</Name><GatewayHostName>shared.example</GatewayHostName><GatewayCredentialName>Edge</GatewayCredentialName></RoyalRDSGateway>",
      );
      expect(out.hosts[0].guacamoleConfig).toEqual({
        "gateway-hostname": "shared.example",
        "gateway-username": "gw",
        "gateway-domain": "EDGE",
      });
    });

    it("takes the folder's gateway, and none when it is off", () => {
      expect(
        read("<RDSGatewayFromParent>True</RDSGatewayFromParent>").hosts[0]
          .guacamoleConfig,
      ).toEqual({ "gateway-hostname": "folder.example" });
      expect(
        read(
          "<GatewayUsageMethod>0</GatewayUsageMethod><GatewayHostName>gw.example</GatewayHostName>",
        ).hosts[0].guacamoleConfig,
      ).toBeUndefined();
    });
  });

  it("refuses a document with nothing readable in it", () => {
    expect(() =>
      parseApp("royalts", [{ name: "x.rtsz", content: "<RTSZDocument/>" }]),
    ).toThrow(/Encrypted/);
  });
});

/* Remmina master, February 2026. */
const secret = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1));
function remminaPassword(plain: string): string {
  const data = Buffer.alloc(Math.ceil((plain.length + 1) / 8) * 8);
  data.write(plain);
  const cipher = createCipheriv(
    "des-ede3-cbc",
    secret.subarray(0, 24),
    secret.subarray(24),
  );
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString(
    "base64",
  );
}

describe("Remmina", () => {
  const profile = (name: string, ...rest: string[]) => ({
    name: `${name}.remmina`,
    content: lines("[remmina]", `name=${name}`, ...rest),
  });

  it("brings the RD Gateway of an RDP profile", () => {
    const { hosts } = parseApp("remmina", [
      profile(
        "pc",
        "protocol=RDP",
        "server=pc.example",
        "gateway_server=gw.example:8443",
        "gateway_username=gw",
        `gateway_password=${remminaPassword("gw-pass")}`,
        "gateway_domain=EDGE",
      ),
      {
        name: "remmina.pref",
        content: lines("[remmina_pref]", `secret=${secret.toString("base64")}`),
      },
    ]);
    expect(hosts[0].guacamoleConfig).toEqual({
      "gateway-hostname": "gw.example",
      "gateway-port": "8443",
      "gateway-username": "gw",
      "gateway-password": "gw-pass",
      "gateway-domain": "EDGE",
    });
  });

  const files = [
    profile(
      "web",
      "group=Work/Web",
      "protocol=SSH",
      "server=10.0.0.1:2200",
      "username=deploy",
      `password=${remminaPassword("hunter22")}`,
      "ssh_auth=1",
      "ssh_privatekey=/home/me/.ssh/id_web",
      "ssh_tunnel_enabled=1",
      "ssh_tunnel_server=jump.example:2222",
      "ssh_tunnel_username=ops",
    ),
    profile("win", "protocol=RDP", "server=10.0.0.2", "domain=CORP"),
    profile(
      "screen",
      "protocol=VNC",
      "server=10.0.0.3:1",
      "ssh_tunnel_enabled=1",
      "ssh_tunnel_loopback=1",
    ),
    profile("ftp", "protocol=NX", "server=10.0.0.4"),
    { name: "id_web", content: KEY },
  ];
  const pref = {
    name: "remmina.pref",
    content: lines("[remmina_pref]", `secret=${secret.toString("base64")}`),
  };

  it("reads folders, protocols, keys and tunnels", () => {
    const parsed = parseAuto([...files, pref], null);
    expect(parsed.format).toBe("remmina");
    expect(parsed.hosts).toMatchObject([
      { name: "jump.example", port: 2222, username: "ops", implied: true },
      {
        name: "web",
        folder: ["Work", "Web"],
        port: 2200,
        password: "hunter22",
        key: KEY,
        hops: [0],
      },
      { name: "win", connectionType: "rdp", port: 3389, domain: "CORP" },
      { name: "screen (SSH)", ip: "10.0.0.3", port: 22, implied: true },
      { name: "screen", connectionType: "vnc", ip: "127.0.0.1", port: 5901 },
    ]);
    expect(parsed.skipped).toEqual([
      { name: "ftp", code: "protocol", detail: "NX" },
    ]);
    expect(parsed.warnings).toEqual([]);
  });

  it("leaves passwords out without remmina.pref", () => {
    const parsed = parseApp("remmina", files);
    expect(parsed.hosts[1].password).toBeUndefined();
    expect(parsed.warnings).toEqual([{ name: "web", code: "password" }]);
  });
});

/* Tabby 1.0.238, config version 8. */
const tabbyConfig = lines(
  "version: 8",
  "profileDefaults:",
  "  ssh:",
  "    options:",
  "      keepaliveInterval: 15000",
  "groups:",
  "  - id: g1",
  "    name: Work",
  "  - id: g2",
  "    name: Web",
  "    parentGroupId: g1",
  "    defaults:",
  "      ssh:",
  "        options:",
  "          user: deploy",
  "profiles:",
  "  - type: ssh",
  "    id: p1",
  "    name: web",
  "    group: g2",
  "    options:",
  "      host: 10.0.0.1",
  "      port: 2200",
  "      jumpHost: p2",
  "      agentForward: true",
  "      privateKeys: ['vault://k1']",
  "  - type: ssh",
  "    id: p2",
  "    name: bastion",
  "    options:",
  "      host: 192.0.2.1",
  "      auth: agent",
  "  - type: telnet",
  "    name: switch",
  "    options:",
  "      host: 10.0.0.9",
  "  - type: serial",
  "    name: console",
);

function tabbyVault(passphrase: string, contents: unknown): string {
  const salt = randomBytes(8);
  const iv = randomBytes(16);
  const cipher = createCipheriv(
    "aes-256-cbc",
    pbkdf2Sync(passphrase, salt, 100_000, 32, "sha512"),
    iv,
  );
  const data = Buffer.concat([
    cipher.update(JSON.stringify(contents)),
    cipher.final(),
  ]);
  return lines(
    "vault:",
    "  version: 1",
    `  contents: ${data.toString("base64")}`,
    `  keySalt: ${salt.toString("hex")}`,
    `  iv: ${iv.toString("hex")}`,
  );
}

const secrets = [
  {
    type: "file",
    key: { id: "k1", description: "web key" },
    value: Buffer.from(KEY).toString("base64"),
  },
  {
    type: "ssh:password",
    key: { user: "deploy", host: "10.0.0.1", port: 2200 },
    value: "tabbypass",
  },
];

describe("Tabby", () => {
  const vault = tabbyVault("open sesame", { config: {}, secrets });
  const file = (content: string) => [{ name: "config.yaml", content }];

  it("reads groups, protocols and jump hosts without the passphrase", () => {
    const parsed = parseAuto(file(lines(tabbyConfig, vault)), null);
    expect(parsed.format).toBe("tabby");
    expect(parsed.hosts).toMatchObject([
      {
        name: "web",
        folder: ["Work", "Web"],
        port: 2200,
        username: "deploy",
        hops: [1],
        keyPath: "vault://k1",
        sshOptions: { agentForwarding: true, keepaliveInterval: 15 },
      },
      { name: "bastion", username: "root", agent: true },
      { name: "switch", connectionType: "telnet", port: 23 },
    ]);
    expect(parsed.hosts[0].password).toBeUndefined();
    expect(parsed.skipped).toEqual([
      { name: "console", code: "protocol", detail: "serial" },
    ]);
    expect(parsed.warnings).toContainEqual({ name: "Vault", code: "vault" });
  });

  it("takes passwords and keys from the unlocked vault", () => {
    const parsed = parseApp(
      "tabby",
      file(lines(tabbyConfig, vault)),
      "open sesame",
    );
    expect(parsed.hosts[0]).toMatchObject({ password: "tabbypass", key: KEY });
    expect(parsed.warnings).toEqual([]);
  });

  it("needs the passphrase when the whole config is encrypted", () => {
    const encrypted = lines(
      "version: 8",
      "encrypted: true",
      tabbyVault("open sesame", {
        config: {
          profiles: [{ type: "ssh", name: "a", options: { host: "h" } }],
        },
        secrets: [],
      }),
    );
    expect(() => parseAuto(file(encrypted), null)).toThrow(/passphrase/);
    expect(() => parseApp("tabby", file(encrypted), "wrong")).toThrow(/wrong/);
    expect(
      parseApp("tabby", file(encrypted), "open sesame").hosts,
    ).toMatchObject([{ name: "a" }]);
  });

  it("stops at an alias bomb", () => {
    const bomb = lines("profiles:", "  - &a x", ...Array(1100).fill("  - *a"));
    expect(() => parseApp("tabby", file(bomb))).toThrow(/not valid YAML/);
  });
});

/* An Asbru 6.4.1 export of a selection. */
const asbru = lines(
  "---",
  "__PAC__EXPORTED__:",
  "  children:",
  "    f1: 1",
  "defaults:",
  "  use proxy: 0",
  "f1:",
  "  _is_group: 1",
  "  name: Prod - copy",
  "  parent: __PAC__EXPORTED__",
  "h1:",
  "  _is_group: 0",
  "  name: web - copy",
  "  parent: f1",
  "  method: SSH",
  "  ip: 10.0.0.1",
  "  port: 2200",
  "  user: deploy",
  "  pass: ciphered",
  "  auth type: publickey",
  "  public key: /home/me/.ssh/id_web",
  "  use proxy: 3",
  "  jump ip: 192.0.2.1",
  "  jump port: 22",
  "  jump user: ops",
  "  options: ' -A -o \"ServerAliveInterval=60\"'",
  "h2:",
  "  name: db",
  "  parent: f1",
  "  method: SSH",
  "  ip: 10.0.0.2",
  "  options: ' -o \"ProxyCommand=ssh -W %h:%p ops@192.0.2.1\"'",
  "h3:",
  "  name: odd",
  "  parent: f1",
  "  method: SSH",
  "  ip: 10.0.0.3",
  "  options: ' -o \"ProxyCommand=corkscrew p 80 %h %p\"'",
  "h4:",
  "  name: win",
  "  parent: f1",
  "  method: RDP (xfreerdp)",
  "  ip: 10.0.0.4",
  "  options: ' /d:CORP /cert:ignore'",
  "h5:",
  "  name: screen",
  "  parent: __PAC__EXPORTED__",
  "  method: VNC",
  "  ip: 10.0.0.5",
  "h6:",
  "  name: serial",
  "  parent: f1",
  "  method: Serial (cu)",
);

describe("Asbru", () => {
  const parsed = parseAuto([{ name: "export.yml", content: asbru }], null);

  it("reads folders, protocols, keys and jump hosts", () => {
    expect(parsed.format).toBe("asbru");
    expect(parsed.hosts).toMatchObject([
      {
        name: "web",
        folder: ["Prod"],
        port: 2200,
        keyPath: "/home/me/.ssh/id_web",
        sshOptions: { agentForwarding: true, keepaliveInterval: 60 },
        hops: [1],
      },
      { name: "192.0.2.1", username: "ops", implied: true },
      { name: "db", hops: [1] },
      { name: "odd" },
      { name: "win", connectionType: "rdp", domain: "CORP" },
      { name: "screen", connectionType: "vnc", folder: [] },
    ]);
    expect(parsed.skipped).toEqual([
      { name: "serial", code: "protocol", detail: "Serial (cu)" },
    ]);
    expect(parsed.warnings).toContainEqual({ name: "web", code: "password" });
    expect(parsed.warnings).toContainEqual({
      name: "odd",
      code: "proxyCommand",
      detail: "ProxyCommand=corkscrew p 80 %h %p",
    });
  });
});

describe("picking a format", () => {
  it("tells an SSH config from the other files", () => {
    const config = { name: "config", content: "Host a\n  HostName 1.2.3.4" };
    expect(detectFormat([{ name: "id", content: KEY }, config])).toBe(
      "sshconfig",
    );
  });

  it("sets up a key login when a key or its path is known", () => {
    const parsed = parseApp("sshconfig", [
      {
        name: "config",
        content: lines(
          "Host a",
          "  HostName 1.2.3.4",
          "  IdentityFile ~/.ssh/a",
        ),
      },
      { name: "a", content: KEY },
    ]);
    expect(toTermixRow(parsed.hosts[0], "me")).toMatchObject({
      username: "me",
      authType: "key",
      key: KEY,
    });
  });
});
