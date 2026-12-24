import http from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  dialAddress,
  guessScheme,
  openTcp,
} from "../../../features/tunnels/web-probe.js";
import { selfSignedPair } from "../../tls/test-certs.js";

const servers: net.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function port(server: net.Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}
const guess = async (server: net.Server) =>
  guessScheme(openTcp("127.0.0.1", await port(server)));

describe("asking a port what it speaks", () => {
  it("knows http and https", async () => {
    const answer: http.RequestListener = (_req, res) => res.end();
    expect(await guess(http.createServer(answer))).toBe("http");
    const pair = await selfSignedPair("localhost");
    const secure = https.createServer(
      { cert: pair.certificate, key: pair.privateKey },
      answer,
    );
    expect(await guess(secure)).toBe("https");
  });

  it("offers nothing for another service or a closed port", async () => {
    const ssh = net.createServer((socket) => socket.end("SSH-2.0-test\r\n"));
    expect(await guess(ssh)).toBeNull();
    expect(await guessScheme(openTcp("127.0.0.1", 1))).toBeNull();
  });

  it("dials loopback for a wildcard", () => {
    expect(dialAddress("0.0.0.0")).toBe("127.0.0.1");
    expect(dialAddress("")).toBe("127.0.0.1");
    expect(dialAddress("::")).toBe("::1");
    expect(dialAddress("10.0.0.2")).toBe("10.0.0.2");
  });
});
