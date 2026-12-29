import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { startServer, type TestServer } from "./helpers.js";

let ssh: LocalSshServer;
let server: TestServer;
let root: string;
let locked: string;
const realPath = process.env.PATH;

const inLocked = (name: string) => path.join(locked, name);
const post = (route: string, body: Record<string, unknown>, method = "POST") =>
  server.request(method, route, { body: { sessionId: "s1", ...body } });
const useSudoPassword = async (password: string) =>
  expect((await post("/sudo-password", { password })).status).toBe(200);

/** Asks for a password, or not, and lets the command write in `locked`. */
function installSudo(asks: boolean) {
  const script = `#!/bin/sh
shift 3
${asks ? 'IFS= read -r p; [ "$p" = "right" ] || { echo "Sorry, try again."; exit 1; }' : ""}
chmod 755 "${locked}"
"$@"
code=$?
chmod 555 "${locked}"
exit $code
`;
  fs.writeFileSync(path.join(root, "bin", "sudo"), script, { mode: 0o755 });
}

describe.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a folder only root may write to",
  () => {
    beforeAll(async () => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "fm-sudo-"));
      locked = path.join(root, "it's locked");
      fs.mkdirSync(path.join(root, "bin"));
      process.env.PATH = `${path.join(root, "bin")}:${realPath}`;
      ssh = await startLocalSshServer(root);
      const host = {
        id: 1,
        ip: "127.0.0.1",
        port: ssh.port,
        username: "tester",
        userId: "user-1",
        authType: "password",
        password: "secret",
      };
      server = await startServer({ sshHosts: [host] });
      const connected = await post("/connect", { hostId: 1, ...host });
      expect(connected.status, JSON.stringify(connected.body)).toBe(200);
    });

    beforeEach(async () => {
      if (fs.existsSync(locked)) {
        fs.chmodSync(locked, 0o755);
        fs.rmSync(locked, { recursive: true });
      }
      fs.mkdirSync(locked);
      fs.writeFileSync(inLocked("old.txt"), "old");
      fs.chmodSync(locked, 0o555);
      installSudo(true);
      await useSudoPassword("right");
    });

    afterAll(async () => {
      process.env.PATH = realPath;
      await post("/disconnect", {});
      await server.close();
      await ssh.close();
      fs.chmodSync(locked, 0o755);
      fs.rmSync(root, { recursive: true, force: true });
    });

    const upload = async (
      name: string,
      content: Buffer,
      overwrite = "true",
    ) => {
      const form = new FormData();
      form.append("sessionId", "s1");
      form.append("path", locked);
      form.append("overwrite", overwrite);
      form.append("uploadRoot", locked);
      form.append("file", new Blob([new Uint8Array(content)]), name);
      const res = await fetch(`${server.baseUrl}/uploadFileStream`, {
        method: "POST",
        headers: { "x-test-user": "user-1" },
        body: form,
      });
      return { status: res.status, body: await res.text() };
    };

    it("creates folders and files, and renames", async () => {
      const folder = await post("/createFolder", {
        path: locked,
        folderName: "new folder",
      });
      expect(folder.status, JSON.stringify(folder.body)).toBe(200);
      const file = await post("/createFile", {
        path: locked,
        fileName: "new.txt",
      });
      expect(file.status, JSON.stringify(file.body)).toBe(200);
      const renamed = await post(
        "/renameItem",
        { oldPath: inLocked("new.txt"), newName: "named.txt" },
        "PUT",
      );
      expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
      expect(fs.readdirSync(locked).sort()).toEqual([
        "named.txt",
        "new folder",
        "old.txt",
      ]);
    });

    it("does not rename over another file", async () => {
      await post("/createFile", { path: locked, fileName: "new.txt" });
      const renamed = await post(
        "/renameItem",
        { oldPath: inLocked("new.txt"), newName: "old.txt" },
        "PUT",
      );
      expect(renamed.status).not.toBe(200);
      expect(fs.readFileSync(inLocked("old.txt"), "utf8")).toBe("old");
    });

    // A cached sudo login never reads the password, which must not end up
    // in the file.
    it.each([true, false])("uploads a file, sudo asks: %s", async (asks) => {
      installSudo(asks);
      const content = Buffer.alloc(300_000, "line\nwith \0 bytes\n");
      const res = await upload("big.bin", content);
      expect(res.status, res.body).toBe(200);
      expect(fs.readFileSync(inLocked("big.bin")).equals(content)).toBe(true);
    });

    it("saves a file from the editor", async () => {
      const content = "text\n".repeat(15_000);
      const res = await post("/writeFile", {
        path: inLocked("it's new.conf"),
        content,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(fs.readFileSync(inLocked("it's new.conf"), "utf8")).toBe(content);
      expect(fs.readdirSync(locked).sort()).toEqual([
        "it's new.conf",
        "old.txt",
      ]);
    });

    it("keeps an existing file when it may not be replaced", async () => {
      const res = await upload("old.txt", Buffer.from("new"), "false");
      expect(res.status).not.toBe(200);
      expect(fs.readFileSync(inLocked("old.txt"), "utf8")).toBe("old");
    });

    it("sends a resumable upload to the plain one", async () => {
      const res = await post("/uploads/start", {
        directory: locked,
        name: "big.bin",
        size: 10,
        modified: 1,
        fingerprint: "abcdefgh",
      });
      expect(res.body).toEqual({ resumable: false });
    });

    it("uploads in chunks", async () => {
      for (const [offset, text] of [
        [0, "first "],
        [6, "second"],
      ] as const) {
        const query = new URLSearchParams({
          sessionId: "s1",
          path: locked,
          fileName: "parts.txt",
          offset: String(offset),
          totalSize: "12",
        });
        const res = await fetch(`${server.baseUrl}/uploadFileChunk?${query}`, {
          method: "POST",
          headers: {
            "x-test-user": "user-1",
            "content-type": "application/octet-stream",
          },
          body: text,
        });
        expect(res.status, await res.text()).toBe(200);
      }
      expect(fs.readFileSync(inLocked("parts.txt"), "utf8")).toBe(
        "first second",
      );
    });

    it("says permission denied when sudo refuses the password", async () => {
      await useSudoPassword("wrong");
      const folder = await post("/createFolder", {
        path: locked,
        folderName: "new",
      });
      expect(folder.status).toBe(403);
      expect((await upload("a.txt", Buffer.from("a"))).status).toBe(403);
      expect(fs.readdirSync(locked)).toEqual(["old.txt"]);
    });
  },
);
