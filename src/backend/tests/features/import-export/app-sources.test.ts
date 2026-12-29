// Import from Guacamole, Nexterm, XPipe and Active Directory.

import { describe, expect, it } from "vitest";
import {
  detectFormat,
  ImportFormatError,
  parseAuto,
  toTermixRow,
  type ImportFile,
} from "../../../features/import-export/importers/index.js";
import { organizationalUnits } from "../../../features/import-export/importers/active-directory.js";
import {
  batchCsv,
  batchJson,
  batchYaml,
  computers,
  dump,
  inPlace,
  NEXTERM_KEY,
  sealed,
  stored,
  userMapping,
  vault,
} from "./app-sources.samples.js";

const read = (content: string, password?: string) =>
  parseAuto([{ name: "file", content }], null, password);

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ImportFormatError);
    return (error as ImportFormatError).code;
  }
  return "no error";
};

const base = { tags: [], notes: "" };

describe("Guacamole user-mapping.xml", () => {
  const out = read(userMapping);

  it("reads each connection, and the one right under a user", () => {
    expect(out.format).toBe("guacamole");
    expect(out.hosts).toEqual([
      {
        ...base,
        name: "build box",
        ip: "10.0.0.5",
        port: 2222,
        username: "deploy",
        password: "a&b <c>",
        folder: [],
        connectionType: "ssh",
      },
      {
        ...base,
        name: "desktop",
        ip: "win.example.test",
        port: 3389,
        username: "",
        folder: [],
        connectionType: "rdp",
        rdpSecurity: "rdp",
        rdpIgnoreCert: true,
        guacamoleConfig: { "disable-audio": false, microphone: true },
      },
      {
        ...base,
        name: "DEFAULT",
        ip: "10.0.0.11",
        port: 5900,
        username: "",
        folder: [],
        connectionType: "vnc",
      },
    ]);
  });

  it("names what it left empty or behind", () => {
    expect(out.warnings).toEqual([
      { name: "desktop", code: "notTaken", detail: "recording-path" },
      { name: "desktop", code: "token", detail: "username, password" },
    ]);
  });
});

describe.each(["guacamole-mysql", "guacamole-pg", "guacamole-pg-inserts"])(
  "a %s dump",
  (name) => {
    const out = read(dump(name));
    const host = (label: string) =>
      out.hosts.find((entry) => entry.name === label)!;

    it("reads the connections with their groups", () => {
      expect(out.format).toBe("guacamole");
      expect(out.hosts.map((entry) => entry.name)).toEqual([
        "web-ssh",
        "win 'dc'",
        "screen",
        "switch",
      ]);
      expect(host("web-ssh")).toEqual({
        ...base,
        name: "web-ssh",
        ip: "web.example.test",
        port: 2222,
        username: "deploy",
        // Quotes, a backslash, a tab and SQL look-alikes, byte for byte.
        password: "p'w\"d\\n;),(--x\tü",
        folder: ["Prod", 'Web "front"'],
        connectionType: "ssh",
        sshOptions: { keepaliveInterval: 30 },
      });
      expect(host("win 'dc'")).toEqual({
        ...base,
        name: "win 'dc'",
        ip: "10.0.0.5",
        port: 3389,
        username: "admin",
        domain: "CORP",
        folder: ["Prod"],
        connectionType: "rdp",
        rdpSecurity: "nla",
        rdpIgnoreCert: true,
        guacamoleConfig: { "enable-wallpaper": true, "color-depth": "24" },
      });
      expect(host("screen")).toMatchObject({
        port: 5901,
        password: "vnc-made-up",
        folder: [],
        guacamoleConfig: { "read-only": false },
      });
      expect(host("switch")).toMatchObject({
        port: 23,
        username: "",
        folder: ["Lab; (old)"],
        guacamoleConfig: { "username-regex": "line one\r\nline two\\" },
      });
    });

    it("says what was skipped and what stayed behind", () => {
      expect(out.skipped).toEqual([
        { name: "pod", code: "protocol", detail: "kubernetes" },
      ]);
      expect(out.warnings).toContainEqual({
        name: "web-ssh",
        code: "notTaken",
        detail: "color-scheme",
      });
      expect(out.warnings).toContainEqual({
        name: "win 'dc'",
        code: "notTaken",
        detail: "enable-sftp, sftp-password",
      });
      expect(out.warnings).toContainEqual({
        name: "win 'dc'",
        code: "token",
        detail: "password",
      });
    });
  },
);

describe("Guacamole batch import files", () => {
  it("reads JSON", () => {
    const out = read(batchJson);
    expect(out.format).toBe("guacamole");
    expect(out.hosts).toEqual([
      {
        ...base,
        name: "api",
        ip: "10.0.0.6",
        port: 22,
        username: "ops",
        folder: ["Prod", "API"],
        connectionType: "ssh",
      },
    ]);
    expect(out.skipped).toEqual([
      { name: "kube", code: "protocol", detail: "kubernetes" },
      { name: "empty", code: "noHost" },
    ]);
  });

  it("reads YAML", () => {
    const out = read(batchYaml);
    expect(out.format).toBe("guacamole");
    expect(out.hosts).toMatchObject([
      { name: "api", ip: "10.0.0.6", username: "ops", folder: ["Prod", "API"] },
      { name: "switch.example.test", port: 23, connectionType: "telnet" },
    ]);
  });

  it("reads CSV and leaves attributes out", () => {
    const out = read(batchCsv);
    expect(out.format).toBe("guacamole");
    expect(out.hosts).toEqual([
      {
        ...base,
        name: "win",
        ip: "10.0.0.7",
        port: 3389,
        username: "admin",
        password: 'p,w"d',
        domain: "CORP",
        folder: ["Desktops"],
        connectionType: "rdp",
      },
    ]);
    expect(out.warnings).toEqual([]);
  });

  it("leaves an ordinary host list to the CSV importer", () => {
    expect(
      detectFormat([
        {
          name: "hosts.csv",
          content: "name,protocol,hostname,group\nweb,ssh,10.0.0.5,Prod\n",
        },
      ]),
    ).toBe("termius");
  });
});

describe.each(["nexterm-sqlite", "nexterm-mysql"])("a %s dump", (name) => {
  const out = read(dump(name), NEXTERM_KEY);
  const host = (label: string) =>
    out.hosts.find((entry) => entry.name === label)!;

  it("reads entries with folders, logins, keys and jump hosts", () => {
    expect(out.format).toBe("nexterm");
    expect(out.hosts.map((entry) => entry.name)).toEqual([
      "bastion",
      "db's",
      "win",
      "screen",
    ]);
    expect(host("bastion")).toEqual({
      name: "bastion",
      ip: "10.0.1.1",
      // Handed down by the folder.
      port: 2200,
      // Its own default login, ahead of the folder's.
      username: "ops",
      password: "pa'ss\\word;",
      folder: ["Prod"],
      tags: ["edge"],
      notes: 'first "hop"\nsecond line',
      connectionType: "ssh",
    });
    expect(host("db's")).toEqual({
      ...base,
      name: "db's",
      ip: "db.example.test",
      port: 22,
      username: "deploy",
      key: "made up key\nsecond line\n",
      keyPassword: "made up phrase",
      folder: ["Prod", "DB"],
      connectionType: "ssh",
      hops: [0],
    });
    expect(host("win")).toEqual({
      ...base,
      name: "win",
      ip: "10.0.1.5",
      port: 3389,
      username: "admin",
      domain: "CORP",
      password: "win-made-up",
      folder: ["Desktops"],
      connectionType: "rdp",
      rdpSecurity: "nla",
      guacamoleConfig: {
        "server-layout": "de-de-qwertz",
        "disable-audio": true,
      },
    });
    expect(host("screen")).toMatchObject({
      port: 5901,
      username: "",
      password: "vnc-made-up",
      folder: [],
    });
  });

  it("names the Proxmox guest and the protocol it has no use for", () => {
    expect(out.skipped).toEqual([
      { name: "guest", code: "proxmox" },
      { name: "files", code: "protocol", detail: "ftp" },
    ]);
    expect(out.warnings).toEqual([]);
  });

  it("brings the hosts over without secrets when there is no key", () => {
    const locked = read(dump(name));
    expect(locked.hosts).toHaveLength(4);
    for (const entry of locked.hosts) {
      expect(entry.password ?? entry.key ?? entry.keyPassword).toBeUndefined();
    }
    expect(locked.hosts[1].username).toBe("deploy");
    expect(locked.warnings).toEqual([{ name: "Nexterm", code: "secretKey" }]);
  });

  it("says when the key is wrong", () => {
    expect(code(() => read(dump(name), "f".repeat(64)))).toBe("wrongPassword");
    expect(code(() => read(dump(name), "not hex"))).toBe("wrongPassword");
  });
});

describe("Nexterm damage", () => {
  it("names a host whose one password will not open", () => {
    const text = dump("nexterm-sqlite").replace(/,'8880[0-9a-f]+'\)/, ",'00')");
    const out = read(text, NEXTERM_KEY);
    expect(out.warnings).toEqual([{ name: "bastion", code: "password" }]);
    expect(out.hosts[0].password).toBeUndefined();
    expect(out.hosts[2].password).toBe("win-made-up");
  });

  it("asks for --hex-blob when the secrets were mangled", () => {
    const text = dump("nexterm-mysql").replace(/0x7E05[0-9A-F]+/, "'\uFFFD~'");
    expect(code(() => read(text, NEXTERM_KEY))).toBe("unreadable");
  });

  it("ends folders that point at each other", () => {
    const text = [
      "CREATE TABLE folders(id, name, parentId);",
      "INSERT INTO folders VALUES(1,'A',2),(2,'B',1);",
      "CREATE TABLE entries(id, folderId, type, renderer, name, config);",
      `INSERT INTO entries VALUES(1,1,'server','x','loop','{"protocol":"ssh","ip":"10.0.0.1","jumpHosts":[9]}');`,
      "CREATE TABLE entries_identities(entryId, identityId);",
    ].join("\n");
    const out = read(text);
    expect(out.hosts[0].folder).toEqual(["B", "A"]);
    expect(out.warnings).toEqual([{ name: "loop", code: "jump" }]);
  });
});

describe("SQL dumps", () => {
  const table = (values: string, head = "") =>
    [
      head,
      "CREATE TABLE guacamole_connection(connection_id, connection_name, protocol, parent_id);",
      "CREATE TABLE guacamole_connection_parameter(connection_id, parameter_name, parameter_value);",
      "INSERT INTO guacamole_connection VALUES(1,'a','ssh',NULL);",
      `INSERT INTO guacamole_connection_parameter VALUES(1,'hostname',${values});`,
    ].join("\n");
  const address = (values: string, head?: string) =>
    read(table(values, head)).hosts[0]?.ip;

  it("reads the ways each tool writes text", () => {
    expect(address("'a''b\\c'")).toBe("a'b\\c");
    expect(address("replace('a\\nb','\\n',char(10))")).toBe("a\nb");
    expect(
      address("replace(replace('a\\r\\nb','\\r',char(13)),'\\n',char(10))"),
    ).toBe("a\r\nb");
    expect(address("unistr('a\\u000ab\\\\c')")).toBe("a\nb\\c");
    expect(address("X'686f7374'")).toBe("host");
    expect(address("_binary 'host'", "-- MySQL dump 10.13")).toBe("host");
    expect(address("E'a\\tb'")).toBe("a\tb");
  });

  it("never runs a call it does not know", () => {
    const out = read(table("load_extension('evil')"));
    expect(out.hosts).toEqual([]);
    expect(out.skipped).toEqual([{ name: "a", code: "noHost" }]);
  });

  it("keeps replace from growing a text", () => {
    expect(read(table("replace('aaaa','a','bbbbbbbb')")).hosts).toEqual([]);
  });

  it("reads a huge value", () => {
    const long = "h".repeat(2_000_000);
    expect(address(`'${long}'`)).toHaveLength(long.length);
  });

  it("refuses a dump that is cut off", () => {
    for (const name of ["guacamole-mysql", "guacamole-pg", "nexterm-sqlite"]) {
      const whole = dump(name);
      const row = name === "guacamole-pg" ? "web.example" : "INSERT INTO";
      const cut = whole.slice(0, whole.lastIndexOf(row) + 30);
      expect(code(() => read(cut))).toBe("unreadable");
    }
    expect(code(() => read(table("'x'").slice(0, -4)))).toBe("unreadable");
    expect(code(() => read(table("replace(".repeat(50))))).toBe("unreadable");
    expect(code(() => read(table("_binary ".repeat(100_000))))).toBe(
      "unreadable",
    );
  });

  it("asks for column names it cannot know", () => {
    const text = "INSERT INTO guacamole_connection VALUES(1,'a','ssh',NULL);";
    expect(code(() => read(text))).toBe("unreadable");
  });
});

describe("broken files", () => {
  it("refuses cut XML, JSON and YAML", () => {
    expect(code(() => read(userMapping.slice(0, 120)))).toBe("unreadable");
    expect(code(() => read(batchJson.slice(0, -9)))).toBe("unreadable");
    expect(code(() => read(`${batchYaml}\n  : [`))).toBe("unreadable");
  });
});

describe("an XPipe vault", () => {
  const out = parseAuto(vault, null);
  const host = (label: string) =>
    out.hosts.find((entry) => entry.name === label)!;

  it("reads connections with categories, logins and gateways", () => {
    expect(out.format).toBe("xpipe");
    expect(host("jump")).toEqual({
      name: "jump",
      ip: "10.0.0.5",
      port: 2222,
      username: "deploy",
      agent: true,
      folder: ["Prod"],
      tags: ["edge"],
      notes: "The way in.",
      connectionType: "ssh",
    });
    expect(host("db")).toEqual({
      ...base,
      name: "db",
      ip: "db.example.test",
      port: 22,
      username: "ops",
      key: "-----BEGIN A PRIVATE KEY-----\n",
      folder: ["Prod", "DB"],
      connectionType: "ssh",
      hops: [0],
    });
    expect(host("win")).toEqual({
      ...base,
      name: "win",
      ip: "10.0.0.9",
      port: 3389,
      username: "admin",
      domain: "CORP",
      folder: [],
      connectionType: "rdp",
      guacamoleConfig: {
        "gateway-hostname": "gw.example.test",
        "gateway-username": "gwuser",
      },
    });
    expect(host("screen")).toMatchObject({
      ip: "10.0.0.11",
      port: 5901,
      username: "viewer",
      connectionType: "vnc",
      hops: [0],
    });
    expect(host("local screen")).toMatchObject({
      ip: "127.0.0.1",
      port: 5900,
      hops: [0],
    });
    expect(host("from config")).toMatchObject({
      ip: "10.0.0.12",
      port: 2200,
      username: "me",
    });
    expect(host("listed host")).toMatchObject({
      ip: "10.0.0.13",
      username: "list user",
    });
    expect(out.hosts).toHaveLength(7);
  });

  it("names what it cannot bring over", () => {
    expect(out.skipped).toEqual([
      { name: "pod", code: "protocol", detail: "k8sPod" },
      { name: "config file", code: "sshConfig" },
      { name: "private", code: "sealed" },
    ]);
    expect(out.warnings).toEqual([
      { name: "db", code: "sealed" },
      { name: "win", code: "sealed" },
      { name: "from config", code: "proxyJump", detail: "nowhere" },
    ]);
  });

  it("says when the whole vault is encrypted", () => {
    const files: ImportFile[] = [
      ...vault.filter((file) => file.name.includes("categories")),
      { name: "storage/stores/a/entry.json", content: sealed },
      { name: "storage/stores/a/store.json", content: sealed },
    ];
    expect(() => parseAuto(files, null)).toThrow(/whole XPipe vault/);
  });

  it("asks for the storage folder when there are no connections", () => {
    const files = vault.filter((file) => file.name.includes("categories"));
    expect(code(() => parseAuto(files, null))).toBe("unreadable");
  });

  it("survives broken and circular entries", () => {
    const category = (id: string, parent: string) => ({
      name: `stores/../categories/${id}/category.json`,
      content: JSON.stringify({ name: id, parentUuid: parent }),
    });
    const out = parseAuto(
      [
        category("a", "b"),
        category("b", "a"),
        ...stored(
          "s1",
          "loop",
          { type: "ssh", host: "h", gateway: "s1", identity: inPlace({}) },
          { categoryUuid: "a" },
        ),
        ...stored("s2", "torn", '{"type":"ssh",'),
        ...stored("s3", "lost", {
          type: "ssh",
          host: "h2",
          gateway: "gone",
          identity: { type: "ref", ref: "gone" },
        }),
      ],
      "xpipe",
    );
    expect(out.hosts[0]).toMatchObject({ folder: ["b", "a"], hops: [0] });
    expect(out.skipped).toEqual([{ name: "torn", code: "invalid" }]);
    expect(out.warnings).toEqual([
      { name: "lost", code: "sealed" },
      { name: "lost", code: "jump" },
    ]);
  });
});

describe("an Active Directory computer list", () => {
  const out = read(computers);

  it("makes Windows machines RDP hosts and Linux ones SSH hosts", () => {
    expect(out.format).toBe("activedirectory");
    expect(out.hosts).toEqual([
      {
        ...base,
        name: "WEB01",
        ip: "web01.corp.example.test",
        port: 3389,
        username: "",
        folder: ["Servers", "Web"],
        notes: 'Front, "main"',
        connectionType: "rdp",
      },
      {
        ...base,
        name: "LNX01",
        ip: "lnx01.corp.example.test",
        port: 22,
        username: "",
        folder: ["Zürich", "Smith, John"],
        connectionType: "ssh",
      },
      {
        ...base,
        name: "PC01",
        ip: "pc01.corp.example.test",
        port: 3389,
        username: "",
        folder: [],
        connectionType: "rdp",
      },
    ]);
    expect(out.skipped).toEqual([
      { name: "MAC01", code: "os", detail: "Mac OS X" },
      { name: "OLD01", code: "noHost" },
      { name: "NAS", code: "os", detail: "?" },
    ]);
  });

  it("splits a DN only where a comma is not escaped", () => {
    expect(organizationalUnits("CN=a\\,OU=no,OU=back\\\\,DC=x")).toEqual([
      "back\\",
    ]);
  });

  it("reads an export without the type line", () => {
    const plain = computers.split("\n").slice(1).join("\n");
    expect(read(plain).hosts).toHaveLength(3);
  });
});

describe("rows for the four", () => {
  it("keeps the RDP security choice on the row", () => {
    const [, desktop] = read(userMapping).hosts;
    expect(toTermixRow(desktop, "root")).toMatchObject({
      rdpSecurity: "rdp",
      rdpIgnoreCert: true,
      guacamoleConfig: { "disable-audio": false, microphone: true },
    });
  });
});
