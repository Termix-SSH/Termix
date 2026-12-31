import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ImportFormatError,
  detectFormat,
  parseApp,
  parseAuto,
  toTermixRow,
} from "../../../features/import-export/importers/index.js";
import { parseCsv } from "../../../features/import-export/importers/csv.js";

const file = (content: string, name = "export") => [{ name, content }];

describe("Termius and other CSV", () => {
  it("reads the Termius import template", () => {
    const csv =
      "\uFEFFGroups,Label,Tags,Hostname/IP,Protocol,Port,Username,Password\r\n" +
      'Prod/Web,web-1,"nginx,prod",10.0.0.5,ssh,2222,deploy,"p,w""d"\r\n' +
      ",bastion,,admin@10.0.0.1,,,,\r\n" +
      "Lab,switch,,10.0.0.9,telnet,,,\r\n" +
      "Lab,odd,,10.0.0.10,serial,,,\r\n" +
      ",empty,,,ssh,22,root,\r\n";
    expect(detectFormat(file(csv))).toBe("termius");
    const out = parseApp("termius", file(csv));
    expect(out.hosts).toEqual([
      {
        name: "web-1",
        ip: "10.0.0.5",
        port: 2222,
        username: "deploy",
        folder: ["Prod", "Web"],
        tags: ["nginx", "prod"],
        notes: "",
        connectionType: "ssh",
        password: 'p,w"d',
      },
      expect.objectContaining({
        name: "bastion",
        ip: "10.0.0.1",
        username: "admin",
        port: 22,
      }),
      expect.objectContaining({
        name: "switch",
        connectionType: "telnet",
        port: 23,
        folder: ["Lab"],
      }),
    ]);
    expect(out.skipped).toEqual([
      { name: "odd", code: "protocol", detail: "serial" },
      { name: "empty", code: "noHost" },
    ]);
  });

  it("reads the exporter layout with a key column", () => {
    const csv =
      'Label,Host,Port,Username,Password,SSH_Key,OS\n"db","10.1.1.1","22","pg","","prod-key","linux"\n';
    const out = parseApp("termius", file(csv));
    expect(out.hosts[0]).toMatchObject({
      name: "db",
      ip: "10.1.1.1",
      username: "pg",
      notes: "Key: prod-key",
    });
    expect(out.hosts[0].password).toBeUndefined();
  });

  it("keeps the domain, MAC address and folders of a Remote Desktop Manager file", () => {
    const csv =
      "Host,Name,ConnectionType,Group,UserName,Domain,Password,MAC\r\n" +
      "10.2.0.1,dc-1,RDPConfigured,Branch\\Office,admin,CORP,pw,00-11-22-AA-BB-CC\r\n" +
      "10.2.0.2,app-1,RDPConfigured,Branch,LAB\\svc,,,not a mac\r\n" +
      "10.2.0.3,web-1,SSHShell,,root,CORP,,\r\n";
    const { hosts } = parseApp("termius", file(csv));
    expect(hosts[0]).toMatchObject({
      folder: ["Branch", "Office"],
      username: "admin",
      domain: "CORP",
      mac: "00:11:22:aa:bb:cc",
    });
    expect(toTermixRow(hosts[0], "")).toMatchObject({
      rdpUser: "admin",
      rdpDomain: "CORP",
      pluginSettings: { "wake-on-lan": { macAddress: "00:11:22:aa:bb:cc" } },
    });
    expect(hosts[1]).toMatchObject({ username: "svc", domain: "LAB" });
    expect(hosts[1].mac).toBeUndefined();
    expect(hosts[2].domain).toBeUndefined();
  });

  it("splits quoted cells with newlines and semicolon files", () => {
    expect(parseCsv('a;b\n"x\ny";2\n')).toEqual([
      ["a", "b"],
      ["x\ny", "2"],
    ]);
  });
});

describe("MobaXterm", () => {
  const moba = [
    "[Bookmarks]",
    "SubRep=",
    "ImgNum=42",
    "router=#109#0%192.168.1.1%22%admin%%-1%-1%%%22%%0%0%0%_MyDocuments_\\keys\\router.ppk%%-1%0%0%0%%1080%0%0%1#MobaFont%10%0%0%0%15%236,236,236%0,0,0%180,180,192%0%-1%0%%xterm%-1%-1%_Std_Colors_0_%80%24%0%1%-1%<none>%%0#0# #-1",
    "",
    "[Bookmarks_1]",
    "SubRep=Prod\\Windows",
    "ImgNum=41",
    "dc01=#91#4%10.0.0.20%3390%Administrator%0%-1%0%0%-1%0%0%-1%0%0%0%0%-1%0#MobaFont%10%0%0%0%15#0# #-1",
    "vnc box=#128#5%10.0.0.30%5901%%0%-1%%#MobaFont#0# #-1",
    "local shell=#123#10%0__PIPE__Bash%%#MobaFont#0# #-1",
  ].join("\r\n");

  it("reads sessions, folders and ports", () => {
    expect(detectFormat(file(moba))).toBe("mobaxterm");
    const out = parseApp("mobaxterm", file(moba));
    expect(out.hosts).toEqual([
      {
        name: "router",
        ip: "192.168.1.1",
        port: 22,
        username: "admin",
        folder: [],
        tags: [],
        notes: "Key: _MyDocuments_\\keys\\router.ppk",
        keyPath: "_MyDocuments_\\keys\\router.ppk",
        connectionType: "ssh",
      },
      expect.objectContaining({
        name: "dc01",
        ip: "10.0.0.20",
        port: 3390,
        username: "Administrator",
        folder: ["Prod", "Windows"],
        connectionType: "rdp",
      }),
      expect.objectContaining({
        name: "vnc box",
        port: 5901,
        connectionType: "vnc",
        username: "",
      }),
    ]);
    expect(out.skipped).toEqual([
      { name: "local shell", code: "protocol", detail: "Shell" },
    ]);
  });

  it("reads sessions with a space or a logout command before the icon", () => {
    const out = parseApp(
      "mobaxterm",
      file(
        [
          "[Bookmarks]",
          "SubRep=",
          "ImgNum=42",
          "GNS3 VM= #109#0%192.168.56.10%22%gns3%%-1%-1%%%%0%0%0%%%#MobaFont%10#0# #-1",
          "cluster=;  logout#109#0%login.example.org%2222%me%%-1%-1#MobaFont%10#0# #-1",
          "switch= #98#1%10.0.0.2%23%admin%%2#MobaFont%10#0# #-1",
          "console= #131#8%0%115200%3%0%0#MobaFont%10#0# #-1",
        ].join("\r\n"),
      ),
    );
    expect(
      out.hosts.map((h) => [
        h.name,
        h.connectionType,
        h.ip,
        h.port,
        h.username,
      ]),
    ).toEqual([
      ["GNS3 VM", "ssh", "192.168.56.10", 22, "gns3"],
      ["cluster", "ssh", "login.example.org", 2222, "me"],
      ["switch", "telnet", "10.0.0.2", 23, "admin"],
    ]);
    expect(out.skipped).toEqual([
      { name: "console", code: "protocol", detail: "Serial" },
    ]);
  });

  it("tells the session type from the type number, not from the icon", () => {
    const out = parseApp(
      "mobaxterm",
      file(
        [
          "[Bookmarks]",
          "SubRep=",
          "ImgNum=42",
          "web=#132#0%10.0.0.5%22%root%%-1%-1#MobaFont%10#0# #-1",
          "desktop=#109#4%10.0.0.6%3389%admin%0%-1#MobaFont%10#0# #-1",
          "screen=#143#5%10.0.0.7%5902%-1%0#MobaFont%10#0# #-1",
          "files=#130#7%10.0.0.8%22%backup%%-1#MobaFont%10#0# #-1",
          "ubuntu=#109#14%Ubuntu%0#MobaFont%10#0# #-1",
        ].join("\r\n"),
      ),
    );
    expect(out.hosts.map((h) => [h.name, h.connectionType, h.port])).toEqual([
      ["web", "ssh", 22],
      ["desktop", "rdp", 3389],
      ["screen", "vnc", 5902],
      ["files", "ssh", 22],
    ]);
    expect(out.skipped).toEqual([
      { name: "ubuntu", code: "protocol", detail: "WSL" },
    ]);
  });
});

describe("PuTTY", () => {
  const reg = [
    "Windows Registry Editor Version 5.00",
    "",
    "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings]",
    '"HostName"=""',
    "",
    "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\My%20Server]",
    '"HostName"="root@10.0.0.7"',
    '"PortNumber"=dword:00000016',
    '"Protocol"="ssh"',
    '"PublicKeyFile"="C:\\\\Users\\\\me\\\\.ssh\\\\id.ppk"',
    "",
    "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\switch]",
    '"HostName"="10.0.0.8"',
    '"PortNumber"=dword:00000017',
    '"UserName"="ops"',
    '"Protocol"="telnet"',
    "",
    "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\com1]",
    '"HostName"="COM1"',
    '"Protocol"="serial"',
    "",
    "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\SshHostKeys]",
    '"ssh-ed25519@22:10.0.0.7"="0x1234"',
  ].join("\r\n");

  it("reads sessions from a registry export", () => {
    expect(detectFormat(file(reg))).toBe("putty");
    const out = parseApp("putty", file(reg));
    expect(out.hosts).toEqual([
      {
        name: "My Server",
        ip: "10.0.0.7",
        port: 22,
        username: "root",
        folder: [],
        tags: [],
        notes: "Key: C:\\Users\\me\\.ssh\\id.ppk",
        keyPath: "C:\\Users\\me\\.ssh\\id.ppk",
        connectionType: "ssh",
      },
      expect.objectContaining({
        name: "switch",
        port: 23,
        username: "ops",
        connectionType: "telnet",
      }),
    ]);
    expect(out.skipped).toEqual([
      { name: "com1", code: "protocol", detail: "serial" },
    ]);
  });
});

describe("SecureCRT", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<VanDyke version="3.0">
  <key name="Sessions">
    <key name="Default">
      <string name="Hostname"></string>
    </key>
    <key name="Prod">
      <key name="__FolderData__"><string name="Is Expanded">1</string></key>
      <key name="Web">
        <key name="web-1">
          <string name="Hostname">10.2.0.1</string>
          <string name="Protocol Name">SSH2</string>
          <dword name="[SSH2] Port">2200</dword>
          <string name="Username">www</string>
          <string name="Description">front &amp; back</string>
        </key>
      </key>
      <key name="router">
        <string name="Hostname">10.2.0.254</string>
        <string name="Protocol Name">Telnet</string>
        <dword name="Port">23</dword>
      </key>
      <key name="modem">
        <string name="Protocol Name">Serial</string>
        <string name="Hostname"></string>
      </key>
    </key>
  </key>
</VanDyke>`;

  it("reads the exported XML with its folders", () => {
    expect(detectFormat(file(xml))).toBe("securecrt");
    const out = parseApp("securecrt", file(xml));
    expect(out.hosts).toEqual([
      {
        name: "web-1",
        ip: "10.2.0.1",
        port: 2200,
        username: "www",
        folder: ["Prod", "Web"],
        tags: [],
        notes: "front & back",
        connectionType: "ssh",
      },
      expect.objectContaining({
        name: "router",
        connectionType: "telnet",
        port: 23,
        folder: ["Prod"],
      }),
    ]);
    expect(out.skipped).toEqual([{ name: "modem", code: "noHost" }]);
  });

  it("reads session .ini files with the folder from their path", () => {
    const ini = [
      'S:"Protocol Name"=SSH2',
      'S:"Hostname"=10.3.0.1',
      'S:"Username"=admin',
      'D:"[SSH2] Port"=00000016',
    ].join("\r\n");
    const out = parseApp("securecrt", [
      { name: "Config/Sessions/Lab/db.ini", content: ini },
      { name: "Config/Sessions/Default.ini", content: ini },
    ]);
    expect(out.hosts).toEqual([
      expect.objectContaining({
        name: "db",
        ip: "10.3.0.1",
        port: 22,
        username: "admin",
        folder: ["Lab"],
      }),
    ]);
  });
});

/** Encrypts like mRemoteNG's AeadCryptographyProvider. */
function mrngEncrypt(text: string, password: string, iterations = 1000) {
  const salt = crypto.randomBytes(16);
  const nonce = crypto.randomBytes(16);
  const key = crypto.pbkdf2Sync(
    Buffer.from(password, "latin1"),
    salt,
    iterations,
    32,
    "sha1",
  );
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(salt);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([salt, nonce, body, cipher.getAuthTag()]).toString(
    "base64",
  );
}

/** Encrypts like the pre 1.75 Rijndael provider. */
function mrngLegacyEncrypt(text: string, password: string) {
  const iv = crypto.randomBytes(16);
  const key = crypto.createHash("md5").update(password, "utf8").digest();
  const cipher = crypto.createCipheriv("aes-128-cbc", key, iv);
  return Buffer.concat([
    iv,
    cipher.update(text, "utf8"),
    cipher.final(),
  ]).toString("base64");
}

function confCons(
  password: string,
  options: { iterations?: number; fullFile?: boolean; legacy?: boolean } = {},
) {
  const iterations = options.iterations ?? 1000;
  const enc = (value: string) =>
    options.legacy
      ? mrngLegacyEncrypt(value, password)
      : mrngEncrypt(value, password, iterations);
  const nodes = `<Node Name="Servers" Type="Container" Expanded="true" Descr="" Icon="mRemoteNG" Panel="General" Id="f1">
    <Node Name="app" Type="Connection" Descr="App server" Icon="SSH" Panel="General" Id="c1" Username="deploy" Domain="" Password="${enc("s3cret!")}" Hostname="10.4.0.1" Protocol="SSH2" Port="22" />
    <Node Name="dc" Type="Connection" Descr="" Icon="RDP" Panel="General" Id="c2" Username="Administrator" Domain="CORP" Password="" Hostname="10.4.0.2" Protocol="RDP" Port="3389" />
    <Node Name="intranet" Type="Connection" Hostname="intranet" Protocol="HTTPS" Port="443" Id="c3" />
  </Node>`;
  const attrs = options.legacy
    ? `Name="Connections" Export="false" Protected="${enc(password === "mR3m" ? "ThisIsNotProtected" : "ThisIsProtected")}" ConfVersion="2.6"`
    : `Name="Connections" Export="false" EncryptionEngine="AES" BlockCipherMode="GCM" KdfIterations="${iterations}" FullFileEncryption="${options.fullFile ? "true" : "false"}" Protected="${enc(password === "mR3m" ? "ThisIsNotProtected" : "ThisIsProtected")}" ConfVersion="2.6"`;
  return `<?xml version="1.0" encoding="utf-8"?>
<mrng:Connections xmlns:mrng="http://mremoteng.org" ${attrs}>${options.fullFile ? enc(nodes) : nodes}</mrng:Connections>`;
}

describe("Remote Desktop files", () => {
  const rdp = (...lines: string[]) =>
    ["screen mode id:i:2", ...lines, ""].join("\r\n");

  it("reads the address, login and RD Gateway", () => {
    const text = rdp(
      "full address:s:desk.corp.example:3390",
      "username:s:CORP\\ada",
      "gatewayhostname:s:gw.example.com:8443",
      "gatewayusagemethod:i:2",
      "loadbalanceinfo:s:tsv://MS Terminal Services Plugin.1.Pool",
    );
    expect(detectFormat(file(text))).toBe("rdp");
    const out = parseApp("rdp", file(text, "work/Ada desk.rdp"));
    expect(out).toEqual({
      skipped: [],
      warnings: [],
      hosts: [
        {
          name: "Ada desk",
          ip: "desk.corp.example",
          port: 3390,
          username: "ada",
          domain: "CORP",
          folder: [],
          tags: [],
          notes: "",
          connectionType: "rdp",
          guacamoleConfig: {
            "gateway-hostname": "gw.example.com",
            "gateway-port": "8443",
            "load-balance-info": "tsv://MS Terminal Services Plugin.1.Pool",
          },
        },
      ],
    });
    expect(toTermixRow(out.hosts[0], "")).toMatchObject({
      connectionType: "rdp",
      guacamoleConfig: { "gateway-hostname": "gw.example.com" },
    });
  });

  it.each([
    ["0", { "disable-audio": false }],
    ["1", { "disable-audio": true, "server-audio": true }],
    ["2", { "disable-audio": true }],
    ["7", undefined],
  ])("reads audiomode %s", (mode, wanted) => {
    const text = rdp("full address:s:pc.lan", `audiomode:i:${mode}`);
    const [host] = parseApp("rdp", file(text)).hosts;
    expect(host.guacamoleConfig).toEqual(wanted);
  });

  it("leaves out a gateway that is switched off", () => {
    const [host] = parseApp(
      "rdp",
      file(
        rdp(
          "full address:s:[2001:db8::5]:3391",
          "server port:i:3389",
          "gatewayhostname:s:gw.example.com",
          "gatewayusagemethod:i:0",
        ),
      ),
    ).hosts;
    expect(host).toMatchObject({ ip: "2001:db8::5", port: 3391 });
    expect(host).not.toHaveProperty("guacamoleConfig");
  });

  it("keeps a RemoteApp and names a file without an address", () => {
    const out = parseApp("rdp", [
      {
        name: "app.rdp",
        content: rdp(
          "alternate full address:s:farm.example",
          "remoteapplicationmode:i:1",
          "remoteapplicationprogram:s:||Excel",
          "alternate shell:s:rdpinit.exe",
        ),
      },
      { name: "broken.rdp", content: rdp() },
      { name: "readme.txt", content: "hello" },
    ]);
    expect(out.hosts[0].guacamoleConfig).toEqual({ "remote-app": "||Excel" });
    expect(out.skipped).toEqual([{ name: "broken", code: "noHost" }]);
    expect(() => parseApp("rdp", file("hello", "readme.txt"))).toThrow(
      ImportFormatError,
    );
  });
});

describe("mRemoteNG RD Gateways", () => {
  const node = (attributes: string) =>
    `<Connections ConfVersion="2.7" EncryptionEngine="AES" BlockCipherMode="GCM" KdfIterations="1000"><Node Name="dc" Type="Connection" Hostname="10.4.0.2" Protocol="RDP" Port="3389" ${attributes} /></Connections>`;
  const read = (attributes: string) =>
    parseApp("mremoteng", file(node(attributes)));

  it("brings the gateway and its own login", () => {
    const out = read(
      `RDGatewayUsageMethod="Always" RDGatewayHostname="gw.example.com" RDGatewayUseConnectionCredentials="No" RDGatewayUsername="gwuser" RDGatewayPassword="${mrngEncrypt("gw-pass", "mR3m")}" RDGatewayDomain="EDGE"`,
    );
    expect(out.hosts[0].guacamoleConfig).toEqual({
      "gateway-hostname": "gw.example.com",
      "gateway-username": "gwuser",
      "gateway-password": "gw-pass",
      "gateway-domain": "EDGE",
    });
    expect(out.skipped).toEqual([]);
  });

  it("uses the host's login when the gateway does", () => {
    expect(
      read(
        'RDGatewayUsageMethod="Detect" RDGatewayHostname="gw.example.com" RDGatewayUseConnectionCredentials="Yes" RDGatewayUsername="old"',
      ).hosts[0].guacamoleConfig,
    ).toEqual({ "gateway-hostname": "gw.example.com" });
  });

  it("ignores one that is off, and says when its password can't be read", () => {
    expect(
      read('RDGatewayUsageMethod="Never" RDGatewayHostname="gw.example.com"')
        .hosts[0].guacamoleConfig,
    ).toBeUndefined();
    expect(
      read(
        'RDGatewayUsageMethod="Always" RDGatewayHostname="gw.example.com" RDGatewayUseConnectionCredentials="No" RDGatewayPassword="bm90IHNlYWxlZA=="',
      ).skipped,
    ).toEqual([{ name: "dc", code: "password" }]);
  });
});

describe("mRemoteNG", () => {
  it("decrypts passwords with the default master password", () => {
    const xml = confCons("mR3m");
    expect(detectFormat(file(xml))).toBe("mremoteng");
    const out = parseApp("mremoteng", file(xml));
    expect(out.hosts).toEqual([
      {
        name: "app",
        ip: "10.4.0.1",
        port: 22,
        username: "deploy",
        folder: ["Servers"],
        tags: [],
        notes: "App server",
        connectionType: "ssh",
        password: "s3cret!",
      },
      expect.objectContaining({
        name: "dc",
        connectionType: "rdp",
        domain: "CORP",
        notes: "",
      }),
    ]);
    expect(out.hosts[1].password).toBeUndefined();
    expect(out.skipped).toEqual([
      { name: "intranet", code: "protocol", detail: "HTTPS" },
    ]);
  });

  it("asks for a custom master password and refuses a wrong one", () => {
    const xml = confCons("Corp-Pass-1", { iterations: 10000 });
    expect(() => parseApp("mremoteng", file(xml))).toThrow(
      expect.objectContaining({ code: "needsPassword" }),
    );
    expect(() => parseApp("mremoteng", file(xml), "nope")).toThrow(
      expect.objectContaining({ code: "wrongPassword" }),
    );
    const out = parseApp("mremoteng", file(xml), "Corp-Pass-1");
    expect(out.hosts[0].password).toBe("s3cret!");
  });

  it("opens fully encrypted files", () => {
    const out = parseApp(
      "mremoteng",
      file(confCons("mR3m", { fullFile: true })),
    );
    expect(out.hosts.map((h) => h.name)).toEqual(["app", "dc"]);
  });

  it("reads files from before 1.75", () => {
    const out = parseApp("mremoteng", file(confCons("mR3m", { legacy: true })));
    expect(out.hosts[0].password).toBe("s3cret!");
  });
});

describe("parseAuto", () => {
  it("refuses files from apps it does not know", () => {
    expect(() => parseAuto(file("hello"), null)).toThrow(ImportFormatError);
  });

  it("refuses broken XML", () => {
    expect(() => parseAuto(file("<VanDyke><key"), "securecrt")).toThrow(
      expect.objectContaining({ code: "unreadable" }),
    );
  });
});

describe("toTermixRow", () => {
  it("fills the username of SSH hosts that have none and joins folders", () => {
    const row = toTermixRow(
      {
        name: "a",
        ip: "10.0.0.1",
        port: 22,
        username: "",
        folder: ["Prod", "Web"],
        tags: [],
        notes: "",
        connectionType: "ssh",
      },
      "root",
    );
    expect(row).toMatchObject({
      username: "root",
      folder: "Prod / Web",
      authType: "none",
      enableSsh: true,
    });
  });

  it("keeps RDP hosts out of SSH and carries the password", () => {
    const row = toTermixRow(
      {
        name: "dc",
        ip: "10.0.0.2",
        port: 3389,
        username: "",
        folder: [],
        tags: [],
        notes: "",
        connectionType: "rdp",
        password: "x",
      },
      "root",
    );
    expect(row).toMatchObject({
      username: "",
      connectionType: "rdp",
      authType: "password",
      password: "x",
      enableSsh: false,
    });
  });
});
