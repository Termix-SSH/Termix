/** Made up files of the four sources, shared by their tests and the fuzzer. */

import { readFileSync } from "node:fs";
import type { ImportFile } from "../../../features/import-export/importers/index.js";

export const dump = (name: string) =>
  readFileSync(new URL(`./dumps/${name}.sql`, import.meta.url), "utf8");

/** The ENCRYPTION_KEY the Nexterm dumps were sealed with. */
export const NEXTERM_KEY = "0123456789abcdef".repeat(4);

const lines = (...all: string[]) => all.join("\n");

export const userMapping = lines(
  "<user-mapping>",
  '  <authorize username="someone" password="not-imported">',
  '    <connection name="build box">',
  "      <protocol>ssh</protocol>",
  '      <param name="hostname">10.0.0.5</param>',
  '      <param name="port">2222</param>',
  '      <param name="username">deploy</param>',
  '      <param name="password">a&amp;b &lt;c&gt;</param>',
  "    </connection>",
  '    <connection name="desktop">',
  "      <protocol>rdp</protocol>",
  '      <param name="hostname">win.example.test</param>',
  '      <param name="username">${GUAC_USERNAME}</param>',
  '      <param name="password">${GUAC_PASSWORD}</param>',
  '      <param name="ignore-cert">true</param>',
  '      <param name="security">rdp</param>',
  '      <param name="enable-audio-input">true</param>',
  '      <param name="disable-audio">false</param>',
  '      <param name="recording-path">/var/recordings</param>',
  "    </connection>",
  "  </authorize>",
  '  <authorize username="other" password="x">',
  "    <protocol>vnc</protocol>",
  '    <param name="hostname">10.0.0.11</param>',
  "  </authorize>",
  "</user-mapping>",
);

export const batchJson = JSON.stringify([
  {
    name: "api",
    protocol: "ssh",
    group: "ROOT/Prod/API/",
    parameters: { hostname: "10.0.0.6", port: 22, username: "ops" },
  },
  {
    name: "kube",
    protocol: "kubernetes",
    parameters: { pod: "web" },
  },
  { name: "empty", protocol: "ssh", parentIdentifier: "3" },
]);

export const batchYaml = lines(
  "---",
  "- name: api",
  "  protocol: ssh",
  "  group: /Prod/API",
  "  parameters:",
  "    hostname: 10.0.0.6",
  "    username: ops",
  "  users:",
  "    - someone",
  "- protocol: telnet",
  "  parameters:",
  "    hostname: switch.example.test",
);

export const batchCsv = lines(
  "name,protocol,username,password,hostname,group,users,groups,guacd-encryption (attribute),domain (parameter)",
  'win,rdp,admin,"p,w""d",10.0.0.7,ROOT/Desktops,,,ssl,CORP',
);

export const computers = lines(
  "#TYPE Selected.Microsoft.ActiveDirectory.Management.ADComputer",
  '"Name","DNSHostName","OperatingSystem","Description","DistinguishedName"',
  '"WEB01","web01.corp.example.test","Windows Server 2022 Standard","Front, ""main""","CN=WEB01,OU=Web,OU=Servers,DC=corp,DC=example,DC=test"',
  '"LNX01","lnx01.corp.example.test","redhat-linux-gnu","","CN=LNX01,OU=Smith\\, John,OU=Z\\C3\\BCrich,DC=corp,DC=example,DC=test"',
  '"PC01","pc01.corp.example.test","Windows 11 Pro","","CN=PC01,CN=Computers,DC=corp,DC=example,DC=test"',
  '"MAC01","mac01.corp.example.test","Mac OS X","","CN=MAC01,DC=corp,DC=example,DC=test"',
  '"OLD01","","Windows 10 Pro","","CN=OLD01,DC=corp,DC=example,DC=test"',
  '"NAS","nas.corp.example.test","","","CN=NAS,DC=corp,DC=example,DC=test"',
);

const ROOT = "aaaaaaaa-0000-0000-0000-000000000000";
const DEFAULT = "97458c07-75c0-4f9d-a06e-92d8cdf67c40";
const PROD = "bbbbbbbb-0000-0000-0000-000000000000";
const DB = "cccccccc-0000-0000-0000-000000000000";

const category = (uuid: string, name: string, parentUuid: string | null) => ({
  name: `storage/categories/${uuid}/category.json`,
  content: JSON.stringify({ uuid, name, parentUuid }, null, 2),
});

export const sealed = JSON.stringify({
  secrets: [{ name: "vault", principal: "x", secret: "y", token: "z" }],
});

/** A connection folder of a vault. */
export function stored(
  id: string,
  name: string,
  store: object | string,
  { categoryUuid = DEFAULT, tags = [] as string[] } = {},
): ImportFile[] {
  return [
    {
      name: `storage/stores/${id}/entry.json`,
      content: JSON.stringify({ uuid: id, name, categoryUuid, tags }, null, 2),
    },
    {
      name: `storage/stores/${id}/store.json`,
      content:
        typeof store === "string" ? store : JSON.stringify(store, null, 2),
    },
  ];
}

export const inPlace = (login: object) => ({
  type: "inPlace",
  identityStore: { type: "localIdentity", ...login },
});

export const vault: ImportFile[] = [
  category(ROOT, "All connections", null),
  category(DEFAULT, "Default", ROOT),
  category(PROD, "Prod", ROOT),
  category(DB, "DB", PROD),
  ...stored(
    "s1",
    "jump",
    {
      type: "ssh",
      host: "10.0.0.5",
      port: 2222,
      gateway: null,
      identity: inPlace({
        username: "deploy",
        password: { type: "none" },
        sshIdentity: { type: "sshAgent" },
      }),
    },
    { categoryUuid: PROD, tags: ["edge"] },
  ),
  { name: "storage/stores/s1/notes.md", content: "The way in.\n" },
  { name: "storage/stores/s1/state.json", content: "{}" },
  ...stored(
    "s2",
    "db",
    {
      type: "ssh",
      host: { value: "db.example.test", available: ["db.example.test"] },
      port: 22,
      gateway: "s1",
      identity: { type: "ref", ref: "i1" },
    },
    { categoryUuid: DB },
  ),
  ...stored("i1", "shared ops", {
    type: "localIdentity",
    username: "ops",
    password: JSON.parse(sealed),
    sshIdentity: {
      type: "file",
      file: "<XPIPE_DATA>/keys/ops",
      password: null,
    },
  }),
  ...stored("s3", "win", {
    type: "rdpSimple",
    host: "10.0.0.9",
    port: 3389,
    gateway: "g1",
    identity: inPlace({
      username: "CORP\\admin",
      password: { type: "inPlace", value: { type: "internal" } },
    }),
  }),
  ...stored("g1", "rd gateway", {
    type: "rdpGateway",
    host: "gw.example.test",
    identity: inPlace({ username: "gwuser" }),
  }),
  ...stored("h1", "saved address", {
    type: "abstractHost",
    host: "10.0.0.11",
    gateway: "s1",
  }),
  ...stored("s4", "screen", {
    type: "vncDirect",
    associatedHost: "h1",
    port: 5901,
    identity: inPlace({ username: "viewer", password: { type: "prompt" } }),
  }),
  ...stored("s5", "local screen", {
    type: "vnc",
    tunnelHost: "s1",
    port: 5900,
    identity: inPlace({}),
  }),
  ...stored("s6", "from config", {
    type: "sshConfigString",
    content:
      "Host alias\n  HostName 10.0.0.12\n  Port=2200\n  User me\n  ProxyJump nowhere",
  }),
  ...stored("s7", "listed host", {
    type: "sshConfigHost",
    hostEntry: {
      name: "listed",
      config: [
        { key: "HostName", value: "10.0.0.13" },
        { key: "User", value: '"list user"' },
      ],
    },
  }),
  ...stored("k1", "pod", { type: "k8sPod", podName: "web" }),
  ...stored("c1", "config file", { type: "sshConfig" }),
  ...stored("sc", "Diff", { type: "script" }),
  ...stored("lo", "Local Machine", { type: "local" }),
  ...stored("x1", "private", sealed),
  { name: "storage/data/keys/ops", content: "-----BEGIN A PRIVATE KEY-----\n" },
];
