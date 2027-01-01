import crypto from "node:crypto";
import { other, unique, user } from "./helpers/client.ts";

import { makeHost, sshHost } from "./helpers/hosts.ts";
import { leavesNothingOpen } from "./helpers/server.ts";
import { closeHost, onHost } from "./helpers/ssh.ts";

const FILES = "/plugin-api/file-manager";
let dir = unique("files");
let sessionId = "";
let host: any;

const get = (path: string, query: Record<string, string> = {}) =>
  user().get(`${FILES}/${path}`, { sessionId, ...query });
const post = (path: string, body: object = {}) =>
  user().post(`${FILES}/${path}`, { sessionId, ...body });
const connect = (id: string) => ({
  sessionId: id,
  hostId: host.id,
  ip: host.ip,
  port: host.port,
  username: host.username,
});

beforeAll(async () => {
  host = await sshHost();
  sessionId = unique("fm");
  // In the home folder: the trash is there too, and only moves are safe.
  dir = `${await onHost("echo $HOME")}/${dir}`;
  await onHost(`mkdir -p ${dir} && printf 'hello\\n' > ${dir}/a.txt`);
  await user().post(`${FILES}/connect`, connect(sessionId));
});

afterAll(async () => {
  await user().post(`${FILES}/disconnect`, { sessionId });
  await onHost(`rm -rf ${dir}`);
  await closeHost();
});

describe("file sessions", () => {
  it("connects, stays alive and closes its connection", async () => {
    await leavesNothingOpen(async () => {
      const id = unique("fm");
      expect(await user().post(`${FILES}/connect`, connect(id))).toMatchObject({
        status: "success",
      });
      const status = () => user().get(`${FILES}/status`, { sessionId: id });
      expect(await status()).toMatchObject({ connected: true });
      await user().post(`${FILES}/keepalive`, { sessionId: id });
      await user().post(`${FILES}/disconnect`, { sessionId: id });
      expect(await status()).toMatchObject({ connected: false });
      await user().want(400, "GET", `${FILES}/listFiles`, {
        query: { sessionId: id, path: "/" },
      });
    });
  });

  it("does not sign in to a host whose key nobody trusted yet", async () => {
    const fresh = await makeHost(user(), { name: unique("fresh") });
    const refused = await user().want(409, "POST", `${FILES}/connect`, {
      body: { ...connect(unique("fm")), hostId: fresh.id },
    });
    expect(refused.json).toMatchObject({
      status: "host_key_changed",
      reason: "unverified",
    });
    await user().want(
      422,
      "GET",
      `/plugin-api/host-metrics/host-metrics/managers/live/${fresh.id}`,
    );
    await user().want(200, "DELETE", `/host/db/host/${fresh.id}`);
  });

  it("refuses missing fields and other people's hosts and sessions", async () => {
    await user().want(400, "POST", `${FILES}/connect`, { body: {} });
    const theirs = await other().call("POST", `${FILES}/connect`, {
      body: connect(unique("fm")),
    });
    expect([400, 403, 404]).toContain(theirs.status);
    const list = await other().call("GET", `${FILES}/listFiles`, {
      query: { sessionId, path: "/" },
    });
    expect([400, 403, 404]).toContain(list.status);
    // A session id only means something to the person who opened it.
    expect(await other().get(`${FILES}/status`, { sessionId })).toEqual({
      status: "success",
      connected: false,
    });
  });

  it("wants a waiting session for a code or a browser sign in", async () => {
    for (const path of ["connect-totp", "connect-browser-sign-in"]) {
      const answer = await user().call("POST", `${FILES}/${path}`, {
        body: { sessionId: "none", totpCode: "123456" },
      });
      expect(answer.status).toBe(404);
    }
  });
});

describe("files and folders", () => {
  it("lists a folder", async () => {
    const { files, path } = await get("listFiles", { path: dir });
    expect(path).toBe(dir);
    expect(files).toContainEqual(
      expect.objectContaining({
        name: "a.txt",
        type: "file",
        size: 6,
        modified: expect.any(String),
        permissions: expect.any(String),
        owner: expect.any(String),
        path: `${dir}/a.txt`,
      }),
    );
    const missing = await user().call("GET", `${FILES}/listFiles`, {
      query: { sessionId, path: `${dir}/none` },
    });
    expect(missing.status).toBe(404);
  });

  it("reads and writes text", async () => {
    expect(await get("readFile", { path: `${dir}/a.txt` })).toMatchObject({
      content: "hello\n",
      path: `${dir}/a.txt`,
    });
    await post("writeFile", { path: `${dir}/a.txt`, content: "changed é\n" });
    expect(await onHost(`cat ${dir}/a.txt`)).toBe("changed é");
    const missing = await user().want(404, "GET", `${FILES}/readFile`, {
      query: { sessionId, path: `${dir}/none` },
    });
    expect(missing.json.fileNotFound).toBe(true);
    await user().want(400, "GET", `${FILES}/readFile`, {
      query: { sessionId },
    });
  });

  it("makes, renames, copies, moves and deletes", async () => {
    await post("createFolder", { path: dir, folderName: "sub" });
    await post("createFile", { path: dir, fileName: "b.txt", content: "" });
    await user().put(`${FILES}/renameItem`, {
      sessionId,
      oldPath: `${dir}/b.txt`,
      newName: "c.txt",
    });
    await post("copyItem", {
      sourcePath: `${dir}/a.txt`,
      targetDir: `${dir}/sub`,
    });
    await user().put(`${FILES}/moveItem`, {
      sessionId,
      oldPath: `${dir}/c.txt`,
      newPath: `${dir}/sub/d.txt`,
    });
    expect((await onHost(`ls ${dir}/sub`)).split("\n").at(-1)).toBe("d.txt");
    expect(await onHost(`ls ${dir}`)).toBe("a.txt\nsub");
    await user().delete(`${FILES}/deleteItem`, {
      sessionId,
      path: `${dir}/sub`,
      isDirectory: true,
      permanent: true,
    });
    expect(await onHost(`ls ${dir}`)).toBe("a.txt");
  });

  it("keeps deleted files in the trash until emptied", async () => {
    const name = unique("trash");
    const path = `${dir}/${name}`;
    const trashed = async () =>
      (await get("trash")).items.find((item) => item.name === name);
    await onHost(`echo x > ${path}`);
    const remove = () =>
      user().delete(`${FILES}/deleteItem`, {
        sessionId,
        path,
        isDirectory: false,
      });
    await remove();
    const item = await trashed();
    expect(item).toMatchObject({ id: expect.any(String), name });
    expect((await get("trash")).retentionDays).toEqual(expect.any(Number));
    await post(`trash/${item.id}/restore`);
    expect(await onHost(`cat ${path}`)).toBe("x");
    await remove();
    await user().delete(`${FILES}/trash/${(await trashed()).id}`, {
      sessionId,
    });
    expect(await trashed()).toBeUndefined();
    await onHost(`echo x > ${path}`);
    await remove();
    await user().delete(`${FILES}/trash`, { sessionId });
    expect((await get("trash")).items).toEqual([]);
  });

  it("changes permissions, finds link targets and resolves paths", async () => {
    expect(
      await post("changePermissions", {
        path: `${dir}/a.txt`,
        permissions: "600",
      }),
    ).toMatchObject({ success: true });
    expect(await onHost(`stat -c %a ${dir}/a.txt`)).toBe("600");
    await onHost(`ln -sfn ${dir}/a.txt ${dir}/link`);
    expect(await get("identifySymlink", { path: `${dir}/link` })).toMatchObject(
      { target: `${dir}/a.txt`, type: "file" },
    );
    expect((await get("resolvePath", { path: "~" })).resolvedPath).toBe(
      await onHost("echo $HOME"),
    );
  });

  it("packs and unpacks archives", async () => {
    const { archivePath } = await post("compressFiles", {
      paths: [`${dir}/a.txt`],
      archiveName: "pack.tar.gz",
      format: "tar.gz",
    });
    expect(archivePath).toBe(`${dir}/pack.tar.gz`);
    await onHost(`mkdir ${dir}/out`);
    const { extractPath } = await post("extractArchive", {
      archivePath,
      extractPath: `${dir}/out`,
    });
    expect(extractPath).toBe(`${dir}/out`);
    expect(await onHost(`find ${dir}/out -type f | wc -l`)).toBe("1");
  });

  it("runs a file and shows what it printed", async () => {
    await onHost(
      `printf '#!/bin/sh\\necho ran\\n' > ${dir}/run.sh; chmod +x ${dir}/run.sh`,
    );
    const answer = await post("executeFile", { filePath: `${dir}/run.sh` });
    expect(answer).toMatchObject({ exitCode: 0 });
    expect(answer.output).toContain("ran");
  });
});

describe("transfers", () => {
  const data = crypto.randomBytes(300_000);

  it("uploads in parts and downloads all or the rest", async () => {
    const half = 150_000;
    for (const offset of [0, half]) {
      const part = data.subarray(offset, offset + half);
      const answer = await user().want(
        200,
        "POST",
        `${FILES}/uploadFileChunk`,
        {
          query: {
            sessionId,
            path: dir,
            fileName: "big.bin",
            offset,
            totalSize: data.length,
          },
          headers: { "content-type": "application/octet-stream" },
          body: part,
        },
      );
      expect(answer.json).toMatchObject({
        nextOffset: offset + part.length,
        complete: offset > 0,
      });
    }
    const sum = crypto.createHash("sha256").update(data).digest("hex");
    expect(await onHost(`sha256sum < ${dir}/big.bin`)).toContain(sum);

    const body = { sessionId, path: `${dir}/big.bin` };
    const all = await user().want(200, "POST", `${FILES}/downloadFileStream`, {
      body,
    });
    expect(all.bytes.equals(data)).toBe(true);
    const some = await user().want(206, "POST", `${FILES}/downloadFileStream`, {
      body,
      headers: { range: "bytes=1000-" },
    });
    expect(some.bytes.equals(data.subarray(1000))).toBe(true);
    expect(some.headers.get("content-range")).toBe(
      `bytes 1000-${data.length - 1}/${data.length}`,
    );
    await user().want(416, "POST", `${FILES}/downloadFileStream`, {
      body,
      headers: { range: `bytes=${data.length}-` },
    });
  });

  it("uploads and downloads small files in one call", async () => {
    await post("uploadFile", {
      path: dir,
      fileName: "small.txt",
      content: Buffer.from("small").toString("base64"),
    });
    expect(await onHost(`cat ${dir}/small.txt`)).toBe("small");
    const answer = await post("downloadFile", { path: `${dir}/small.txt` });
    expect(Buffer.from(answer.content, "base64").toString()).toBe("small");
    await user().want(404, "POST", `${FILES}/downloadFile`, {
      body: { sessionId, path: `${dir}/none` },
    });
  });
});

describe("saved places", () => {
  it.each(["recent", "pinned", "shortcuts"])(
    "adds, lists and removes %s",
    async (kind) => {
      const entry = { hostId: host.id, path: `${dir}/a.txt`, name: "a.txt" };
      const list = () => user().get(`${FILES}/${kind}`, { hostId: host.id });
      await user().post(`${FILES}/${kind}`, entry);
      expect(await list()).toContainEqual(
        expect.objectContaining({ path: entry.path, name: "a.txt" }),
      );
      await user().delete(`${FILES}/${kind}`, entry);
      expect(await list()).toEqual([]);
      await user().want(400, "POST", `${FILES}/${kind}`, { body: {} });
      await user().want(400, "GET", `${FILES}/${kind}`);
    },
  );
});
