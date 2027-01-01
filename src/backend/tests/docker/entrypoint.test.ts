import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const entrypoint = path.resolve(__dirname, "../../../../docker/entrypoint.sh");

/** The lines from one that holds the first text to the next with the second. */
function piece(from: string, to: string): string {
  const lines = fs.readFileSync(entrypoint, "utf8").split("\n");
  const start = lines.findIndex((line) => line.includes(from));
  const end = lines.findIndex((line, i) => i > start && line.includes(to));
  if (start < 0 || end < 0) throw new Error(`${from} not in entrypoint.sh`);
  return lines.slice(start, end).join("\n");
}

/** The chown_data function from the entrypoint, as written there. */
function chownDataFunction(): string {
  const text = fs.readFileSync(entrypoint, "utf8");
  const match = /^chown_data\(\) \{\n[\s\S]*?\n\}\n/m.exec(text);
  if (!match) throw new Error("chown_data not found in entrypoint.sh");
  return match[0];
}

describe.skipIf(process.platform === "win32")("entrypoint chown_data", () => {
  let dir = "";

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("leaves every plugin's data folder alone", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "entrypoint-"));
    const data = path.join(dir, "data");
    const bin = path.join(dir, "bin");
    const log = path.join(dir, "chown.log");
    fs.mkdirSync(path.join(data, "plugin-data", "rec", "nested"), {
      recursive: true,
    });
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(data, "db.sqlite"), "");
    fs.writeFileSync(path.join(data, "plugin-data", "rec", "a.txt"), "");
    fs.writeFileSync(
      path.join(data, "plugin-data", "rec", "nested", "b.txt"),
      "",
    );
    fs.symlinkSync("/etc", path.join(data, "outside"));
    // A stand-in chown that only writes down what it was asked to change.
    fs.writeFileSync(
      path.join(bin, "chown"),
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> "${log}"; done\n`,
      { mode: 0o755 },
    );

    execFileSync(
      "sh",
      ["-c", `${chownDataFunction()}chown_data node:node "$1"`, "sh", data],
      { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
    );

    const args = fs.readFileSync(log, "utf8").trim().split("\n");
    expect(args).toContain("-h");
    expect(args).toContain("node:node");
    expect(args).toContain(data);
    expect(args).toContain(path.join(data, "db.sqlite"));
    expect(args).toContain(path.join(data, "outside"));
    expect(args).toContain(path.join(data, "plugin-data"));
    expect(
      args.filter((arg) =>
        arg.startsWith(path.join(data, "plugin-data") + path.sep),
      ),
    ).toEqual([]);
  });
});

describe.skipIf(process.platform === "win32")("entrypoint settings", () => {
  let dir = "";

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  const load = (saved: string, env: Record<string, string>) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "entrypoint-"));
    fs.writeFileSync(path.join(dir, ".env"), saved);
    const script = `${piece("RUNTIME_ENABLE_SSL_SET=", "Configuring web UI")}
echo "RESULT $ENCRYPTION_KEY $ENABLE_SSL $SSL_PORT $SSL_CERT_PATH"`;
    return execFileSync("sh", ["-ec", script], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, DATA_DIR: dir, ...env },
    });
  };

  it("uses saved keys, lets HTTPS be set outside and says which won", () => {
    const out = load("ENCRYPTION_KEY=saved\nENABLE_SSL=true\nSSL_PORT=9443\n", {
      ENCRYPTION_KEY: "outside",
      ENABLE_SSL: "false",
    });
    expect(out).toContain(
      `RESULT saved false 9443 ${path.join(dir, "ssl/termix.crt")}`,
    );
    expect(out).toContain("WARNING: ENCRYPTION_KEY in");
    expect(out).not.toContain("outside");
    expect(out).not.toContain("WARNING: ENABLE_SSL");
  });

  it("is quiet when both are the same", () => {
    const out = load("ENCRYPTION_KEY=same\n", { ENCRYPTION_KEY: "same" });
    expect(out).not.toContain("WARNING");
  });

  it("puts an address in the certificate as an address", () => {
    const entry = (domain: string) =>
      execFileSync(
        "sh",
        [
          "-ec",
          `DOMAIN="$1"\n${piece('case "$DOMAIN" in', 'cat > "$SSL')}\necho "$DOMAIN_ENTRY"`,
          "sh",
          domain,
        ],
        { encoding: "utf8" },
      ).trim();
    expect(entry("10.0.0.5")).toBe("IP.4");
    expect(entry("fd00::5")).toBe("IP.4");
    expect(entry("termix.example.com")).toBe("DNS.1");
    expect(entry("1.example.com")).toBe("DNS.1");
  });
});

describe.skipIf(process.platform === "win32")("entrypoint IPv6", () => {
  let dir = "";

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  const render = (addresses: string) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "entrypoint-"));
    const conf = path.join(dir, "nginx.conf");
    const list = path.join(dir, "if_inet6");
    fs.writeFileSync(list, addresses);
    fs.writeFileSync(
      conf,
      "  listen 8080;\n  listen 8443 ssl default_server;\n  # listen 1;\n",
    );
    const script = piece("Rootless Podman and IPv6", 'mkdir -p "$DATA_DIR"');
    execFileSync("sh", ["-ec", script.replaceAll("/tmp/nginx", dir)], {
      env: { ...process.env, IPV6_ADDRESSES: list },
    });
    return fs.readFileSync(conf, "utf8").trimEnd().split("\n");
  };

  it("listens on IPv6 beside each port when the system has it", () => {
    expect(render("00000000000000000000000000000001 01 80 10 80 lo\n")).toEqual(
      [
        "  listen 8080;",
        "  listen [::]:8080;",
        "  listen 8443 ssl default_server;",
        "  listen [::]:8443 ssl default_server;",
        "  # listen 1;",
      ],
    );
  });

  it("leaves the config alone without IPv6", () => {
    expect(render("")).toEqual([
      "  listen 8080;",
      "  listen 8443 ssl default_server;",
      "  # listen 1;",
    ]);
  });
});
