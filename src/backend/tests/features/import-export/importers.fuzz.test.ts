/**
 * The files of other apps that hosts are imported from. Whatever is in one,
 * an importer answers with hosts that can be saved, or says it can't read it.
 */
import assert from "node:assert";
import crypto from "node:crypto";
import {
  detectFormat,
  parseApp,
  toTermixRow,
  type AppFormat,
  type ImportFile,
  type ParseOutput,
} from "../../../features/import-export/importers/index.js";
import { fuzz, hostile } from "../../fuzz/harness.js";
import {
  batchCsv,
  batchJson,
  batchYaml,
  computers,
  dump,
  inPlace,
  NEXTERM_KEY,
  stored,
  userMapping,
  vault,
} from "./app-sources.samples.js";

const lines = (...all: string[]) => all.join("\n");

const samples: Record<AppFormat, string[]> = {
  termius: [
    "Groups,Label,Tags,Hostname/IP,Protocol,Port,Username,Password\r\n" +
      'Prod/Web,web-1,"nginx,prod",10.0.0.5,ssh,2222,deploy,"p,w""d"\r\n' +
      "Lab,switch,,admin@10.0.0.9,telnet,,,\r\n",
  ],
  mobaxterm: [
    lines(
      "[Bookmarks]",
      "SubRep=Prod\\Windows",
      "router=#109#0%192.168.1.1%22%admin%%-1%_MyDocuments_\\keys\\r.ppk#MobaFont#0# #-1",
      "dc01=#91#4%10.0.0.20%3390%Administrator%0#MobaFont#0# #-1",
    ),
  ],
  putty: [
    lines(
      "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\My%20Server]",
      '"HostName"="root@10.0.0.7"',
      '"PortNumber"=dword:00000016',
      '"Protocol"="ssh"',
      '"PublicKeyFile"="C:\\\\Users\\\\me\\\\id.ppk"',
    ),
  ],
  securecrt: [
    '<?xml version="1.0"?><VanDyke><key name="Sessions"><key name="Prod">' +
      '<key name="web"><string name="Hostname">10.2.0.1</string>' +
      '<string name="Protocol Name">SSH2</string><dword name="[SSH2] Port">2200</dword>' +
      '<string name="Username">www</string></key></key></key></VanDyke>',
    lines(
      'S:"Protocol Name"=SSH2',
      'S:"Hostname"=10.3.0.1',
      'D:"[SSH2] Port"=00000016',
    ),
  ],
  royalts: [
    "<RTSZDocument><RoyalFolder><ID>f</ID><Name>Lab</Name><CredentialMode>2</CredentialMode>" +
      "<CredentialUsername>CORP\\admin</CredentialUsername></RoyalFolder>" +
      "<RoyalSecureGateway><ID>g</ID><ParentID>f</ParentID><SecureGatewayHost>gw</SecureGatewayHost></RoyalSecureGateway>" +
      "<RoyalSSHConnection><ID>s</ID><ParentID>f</ParentID><Name>router</Name><URI>10.0.0.1</URI>" +
      "<Port>2222</Port><CredentialFromParent>True</CredentialFromParent>" +
      "<SecureGatewayID>g</SecureGatewayID><SecureGatewayUsageMode>1</SecureGatewayUsageMode></RoyalSSHConnection>" +
      "<RoyalRDSConnection><ID>r</ID><ParentID>f</ParentID><URI>dc:3390</URI></RoyalRDSConnection></RTSZDocument>",
  ],
  mremoteng: [
    '<Connections ConfVersion="2.7" EncryptionEngine="AES" BlockCipherMode="GCM" KdfIterations="1000" FullFileEncryption="false">' +
      '<Node Name="Servers" Type="Container"><Node Name="app" Type="Connection" Hostname="10.4.0.1" Protocol="SSH2" Port="22" Username="u" Password="bm90IHNlYWxlZA==" />' +
      '<Node Name="dc" Type="Connection" Hostname="10.4.0.2" Protocol="RDP" RDGatewayUsageMethod="Always" RDGatewayHostname="gw" /></Node></Connections>',
  ],
  rdp: [
    lines(
      "screen mode id:i:2",
      "full address:s:desk.example:3390",
      "username:s:CORP\\ada",
      "gatewayhostname:s:gw.example.com:8443",
      "gatewayusagemethod:i:2",
      "remoteapplicationmode:i:1",
      "remoteapplicationprogram:s:||Excel",
    ),
  ],
  remmina: [
    lines(
      "[remmina]",
      "name=web",
      "group=Work/Web",
      "protocol=SSH",
      "server=[2001:db8::1]:2200",
      "username=deploy",
      "password=AAAAAAAAAAA=",
      "ssh_auth=1",
      "ssh_privatekey=/home/me/.ssh/id_web",
      "ssh_tunnel_enabled=1",
      "ssh_tunnel_server=jump.example:2222",
    ),
    lines(
      "[remmina_pref]",
      "secret=AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=",
    ),
  ],
  asbru: [
    lines(
      "---",
      "f1:",
      "  _is_group: 1",
      "  name: Prod",
      "h1:",
      "  name: web",
      "  parent: f1",
      "  method: SSH",
      "  ip: 10.0.0.1",
      "  port: 2200",
      "  auth type: publickey",
      "  public key: /home/me/.ssh/id_web",
      "  use proxy: 3",
      "  jump ip: 192.0.2.1",
      "  options: ' -A -o \"ServerAliveInterval=60\"'",
      "h2:",
      "  name: db",
      "  method: SSH",
      "  ip: 10.0.0.2",
      "  options: ' -o \"ProxyCommand=ssh -W %h:%p ops@192.0.2.1\"'",
    ),
  ],
  tabby: [
    lines(
      "version: 8",
      "profileDefaults: {ssh: {options: {keepaliveInterval: 15000}}}",
      "groups:",
      "  - {id: g1, name: Work}",
      "  - {id: g2, name: Web, parentGroupId: g1, defaults: {ssh: {options: {user: a}}}}",
      "profiles:",
      "  - {type: ssh, id: p1, name: web, group: g2, options: {host: h, port: 2200, jumpHost: p2, privateKeys: ['vault://k1']}}",
      "  - {type: ssh, id: p2, name: b, options: {host: j, auth: agent}}",
      "vault:",
      "  version: 1",
      "  contents: AAAAAAAAAAAAAAAAAAAAAA==",
      "  keySalt: 0011223344556677",
      "  iv: 00112233445566778899aabbccddeeff",
    ),
  ],
  sshconfig: [
    lines(
      "Include conf.d/*",
      "Host jump",
      "  HostName 192.0.2.1",
      "Host web *.lab !no",
      "  HostName %h.example",
      "  User deploy",
      "  Port 2200",
      "  ProxyJump ops@jump:22,other",
      "  IdentityFile ~/.ssh/id",
      "  ForwardAgent yes",
      "Match host web",
      "  User root",
    ),
  ],
  guacamole: [
    userMapping,
    batchJson,
    batchYaml,
    batchCsv,
    dump("guacamole-mysql"),
    dump("guacamole-pg"),
  ],
  nexterm: [dump("nexterm-sqlite"), dump("nexterm-mysql")],
  xpipe: vault
    .filter((file) => /(store|category)\.json$/.test(file.name))
    .map((file) => file.content),
  activedirectory: [computers],
};

const words: Partial<Record<AppFormat, string[]>> = {
  guacamole: [
    "INSERT INTO guacamole_connection VALUES(",
    "COPY guacamole_connection_parameter FROM stdin;\n",
    "replace(",
    "_binary ",
    "\\.",
    "'",
    "<authorize>",
    "&a ",
    "*a ",
  ],
  nexterm: [
    "INSERT INTO entries VALUES(",
    '"jumpHosts":[1,2]',
    "X'00'",
    "0x",
    "),(",
    "'",
  ],
  xpipe: [
    '"ref":"i1"',
    '"gateway":"s1"',
    '"associatedHost":"s2"',
    '"secrets":[]',
    '"type":"sshConfigString"',
  ],
  activedirectory: ["OU=", "\\,", "\\C3", '"', ",", "\r\n"],
  securecrt: [
    '<key name="x">',
    "</key>",
    "&amp;",
    "<!DOCTYPE a [<!ENTITY b 'cc'>]>",
  ],
  royalts: [
    "<ParentID>f</ParentID>",
    "<ID>f</ID>",
    "<SecureGatewayID>g</SecureGatewayID>",
  ],
  mremoteng: [
    'KdfIterations="2147483647" ',
    'Protected="AAAA" ',
    'FullFileEncryption="true" ',
    '<Node Type="Container">',
    "</Node>",
  ],
  asbru: ["  parent: h1\n", "  <<: *a\n", "&a ", "*a ", "  jump ip: h1\n"],
  tabby: [
    "parentGroupId: g2, ",
    "jumpHost: p1, ",
    "&a ",
    "*a ",
    "<<: *a, ",
    "encrypted: true\n",
  ],
  sshconfig: [
    "Include config\n",
    "ProxyJump web\n",
    "Host *\n",
    "Include /dev/zero\n",
  ],
  termius: ['"', ",", "\r\n", "Hostname,"],
  rdp: [":s:", ":i:", "full address", "[", "]"],
};

/** Every host can become a row, and every jump points at one of the others. */
function sound({ hosts, skipped }: ParseOutput): void {
  assert(Array.isArray(skipped));
  for (const host of hosts) {
    for (const value of [host.name, host.ip, host.username, host.notes]) {
      assert.strictEqual(typeof value, "string");
    }
    assert(
      Number.isInteger(host.port) && host.port > 0 && host.port < 65536,
      "bad port",
    );
    assert(host.folder.every((part) => typeof part === "string"));
    assert(host.tags.every((tag) => typeof tag === "string"));
    assert(["ssh", "rdp", "vnc", "telnet"].includes(host.connectionType));
    for (const hop of host.hops ?? []) {
      assert(Number.isInteger(hop) && hosts[hop], "a jump to no host");
    }
    for (const value of Object.values(host.guacamoleConfig ?? {})) {
      assert(["string", "boolean"].includes(typeof value));
    }
    toTermixRow(host, "root");
  }
}

/** A second file beside the fuzzed one, as a picked folder would have. */
function beside(format: AppFormat, text: string): ImportFile[] {
  const key = { name: "id", content: "-----BEGIN OPENSSH PRIVATE KEY-----\n" };
  const first = { name: "config", content: text };
  // A vault is read by where each file sits.
  if (format === "xpipe") {
    return [
      vault[0],
      ...stored("s1", "fuzzed", text),
      ...stored("s2", "other", {
        type: "ssh",
        host: "h",
        gateway: "s1",
        identity: inPlace({}),
      }),
      { name: "storage/stores/s3/entry.json", content: text },
      { name: "storage/stores/s3/store.json", content: text },
    ];
  }
  if (format !== "remmina") return [first, key];
  const at = text.indexOf("[remmina_pref]");
  if (at < 0) {
    return [first, { name: "remmina.pref", content: samples.remmina[1] }, key];
  }
  return [
    { name: "a.remmina", content: text.slice(0, at) },
    { name: "remmina.pref", content: text.slice(at) },
    key,
  ];
}

const password = crypto.randomBytes(8).toString("hex");

for (const format of Object.keys(samples) as AppFormat[]) {
  fuzz({
    name: `import-${format}`,
    input: hostile(samples[format], {
      words: words[format] ?? ["\n", "=", ":", "%", "#", "65536", "-1"],
    }),
    errors: ["ImportFormatError"],
    // A master password makes some of them derive a key.
    runs: 150,
    run(input) {
      const files = beside(format, input.toString("utf8"));
      detectFormat(files);
      sound(parseApp(format, files));
      if (format === "mremoteng" || format === "tabby") {
        sound(parseApp(format, files, password));
      }
      if (format === "nexterm") {
        sound(parseApp(format, files, NEXTERM_KEY));
      }
    },
  });
}
