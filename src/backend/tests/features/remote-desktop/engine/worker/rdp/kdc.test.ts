import fs from "node:fs";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { kerberosRequest } from "../../../../../../features/remote-desktop/engine/worker/rdp/kdc.js";

// A stand in KDC on its own thread, since the request blocks this one. TCP
// answers with a length prefixed reply, UDP with the request reversed.
const KDC = `
const { parentPort } = require("node:worker_threads");
const net = require("node:net");
const dgram = require("node:dgram");
const http = require("node:http");
const tcp = net.createServer((socket) => {
  socket.once("data", (data) => {
    const body = Buffer.concat([Buffer.from("tcp:"), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    socket.end(Buffer.concat([head, body]));
  });
});
const udp = dgram.createSocket("udp4");
const tcp6 = net.createServer((socket) => {
  socket.once("data", (data) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    socket.end(Buffer.concat([head, data]));
  });
});
udp.on("message", (msg, from) => udp.send(Buffer.from(msg).reverse(), from.port, from.address));
// A KDC proxy, whose /endless answer never stops.
const web = http.createServer((req, res) => {
  if (req.url !== "/endless") return void req.pipe(res);
  const more = () => {
    while (!res.destroyed) if (!res.write(Buffer.alloc(65536))) return void res.once("drain", more);
  };
  more();
});
tcp.listen(0, "127.0.0.1", () => {
  udp.bind(0, "127.0.0.1", () => {
    web.listen(0, "127.0.0.1", () => {
      const ready = (tcp6Port) => parentPort.postMessage({
        tcp: tcp.address().port,
        udp: udp.address().port,
        web: web.address().port,
        tcp6: tcp6Port,
      });
      // Some build machines have no IPv6 at all.
      tcp6.once("error", () => ready(0));
      tcp6.listen(0, "::1", () => ready(tcp6.address().port));
    });
  });
});
`;

let kdc: Worker;
let ports = { tcp: 0, udp: 0, web: 0, tcp6: 0 };

beforeAll(async () => {
  kdc = new Worker(KDC, { eval: true });
  ports = await new Promise((resolve) => kdc.once("message", resolve));
});

afterAll(() => kdc.terminate());

describe("kerberosRequest", () => {
  it("does a TCP round trip", () => {
    const reply = kerberosRequest(
      0,
      `tcp://127.0.0.1:${ports.tcp}`,
      new Uint8Array([1, 2, 3]),
    );
    const body = Buffer.from(reply).subarray(4).toString("latin1");
    expect(body).toBe("tcp:\u0001\u0002\u0003");
  });

  it("reaches a KDC at an IPv6 address", (test) => {
    if (!ports.tcp6) return test.skip();
    const reply = kerberosRequest(
      0,
      `tcp://[::1]:${ports.tcp6}`,
      new Uint8Array([7, 8]),
    );
    expect([...reply].slice(4)).toEqual([7, 8]);
  });

  it("does a UDP round trip", () => {
    const reply = kerberosRequest(
      1,
      `udp://127.0.0.1:${ports.udp}`,
      new Uint8Array([1, 2, 3]),
    );
    expect([...reply]).toEqual([3, 2, 1]);
  });

  it("asks a KDC proxy and stops an answer that never ends", () => {
    const base = `http://127.0.0.1:${ports.web}`;
    const reply = kerberosRequest(2, base, new Uint8Array([1, 2, 3]));
    expect([...reply]).toEqual([1, 2, 3]);
    expect(() =>
      kerberosRequest(2, `${base}/endless`, new Uint8Array([1])),
    ).toThrow("too large");
  });

  it("times out instead of hanging", () => {
    expect(() =>
      kerberosRequest(1, "udp://127.0.0.1:9", new Uint8Array([1]), 500),
    ).toThrow(/time/);
  });

  it("reports a refused connection as an error", () => {
    expect(() =>
      kerberosRequest(0, "tcp://127.0.0.1:1", new Uint8Array([1]), 5000),
    ).toThrow();
  });

  it("never starts a child process", () => {
    const source = fs.readFileSync(
      "src/backend/features/remote-desktop/engine/worker/rdp/kdc.ts",
      "utf8",
    );
    expect(source).not.toMatch(/child_process|execPath|spawn/);
  });
});
