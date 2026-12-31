import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import {
  receiveUpload,
  type StreamedFile,
} from "../../http/streamed-upload.js";

let server: http.Server | null = null;

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done(null)));
  server = null;
});

async function listen(
  onFile: (file: StreamedFile, field: (name: string) => string) => void,
  onEnd: (error?: unknown) => void,
): Promise<string> {
  const app = express();
  app.post("/", (req, res) =>
    receiveUpload(req, res, onFile, (error) => {
      onEnd(error);
      if (!res.headersSent) res.status(error ? 400 : 200).end();
    }),
  );
  server = app.listen(0, "127.0.0.1");
  await new Promise((ready) => server!.once("listening", ready));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/`;
}

describe("receiveUpload", () => {
  it("streams a file bigger than its buffers, with the fields before it", async () => {
    const size = 48 * 1024 * 1024;
    let received = 0;
    let ended = 0;
    let largest = 0;
    let seen: string[] = [];
    const url = await listen(
      ({ name, stream }, field) => {
        seen = [name, field("path"), field("missing"), field("twice")];
        void pipeline(
          stream,
          new Writable({
            write(chunk: Buffer, _encoding, done) {
              received += chunk.length;
              largest = Math.max(largest, stream.readableLength);
              setImmediate(done);
            },
          }),
        );
      },
      (error) => {
        expect(error).toBeUndefined();
        ended++;
      },
    );
    const form = new FormData();
    form.append("path", "/tmp");
    form.append("twice", "a");
    form.append("twice", "b");
    form.append(
      "file",
      new Blob([new Uint8Array(size)]),
      'folder/中文 "a".txt',
    );
    const response = await fetch(url, { method: "POST", body: form });
    expect(response.status).toBe(200);
    expect(seen).toEqual(['中文 "a".txt', "/tmp", "", ""]);
    expect(received).toBe(size);
    expect(ended).toBe(1);
    // A slow reader holds the sender back; the file is never kept whole.
    expect(largest).toBeLessThan(1024 * 1024);
  });

  it("keeps the caller when the body comes after the headers", async () => {
    const caller = new AsyncLocalStorage<string>();
    const seen: (string | undefined)[] = [];
    const app = express();
    app.post("/", (req, res) =>
      caller.run("me", () =>
        receiveUpload(
          req,
          res,
          ({ stream }) => {
            seen.push(caller.getStore());
            stream.resume();
          },
          () => {
            seen.push(caller.getStore());
            res.end();
          },
        ),
      ),
    );
    server = app.listen(0, "127.0.0.1");
    await new Promise((ready) => server!.once("listening", ready));
    const request = http.request({
      port: (server.address() as AddressInfo).port,
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
    });
    request.flushHeaders();
    await new Promise((later) => setTimeout(later, 50));
    request.end(
      '--x\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\nhi\r\n--x--\r\n',
    );
    await new Promise((done) => request.once("response", done));
    expect(seen).toEqual(["me", "me"]);
  });

  it("ends without a file when none was sent", async () => {
    let files = 0;
    const url = await listen(
      () => files++,
      (error) => expect(error).toBeUndefined(),
    );
    const form = new FormData();
    form.append("path", "/tmp");
    expect((await fetch(url, { method: "POST", body: form })).status).toBe(200);
    expect(files).toBe(0);
  });

  it("reports a client that goes away and fails the stream", async () => {
    const outcome = Promise.withResolvers<unknown>();
    const streamFailed = Promise.withResolvers<unknown>();
    const url = await listen(({ stream }) => {
      stream.on("error", streamFailed.resolve);
      stream.resume();
    }, outcome.resolve);
    const request = http.request(url, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=b" },
    });
    request.on("error", () => {});
    request.write(
      '--b\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\npart',
    );
    setTimeout(() => request.destroy(), 50);
    expect(await outcome.promise).toBeInstanceOf(Error);
    expect(await streamFailed.promise).toBeInstanceOf(Error);
  });
});
