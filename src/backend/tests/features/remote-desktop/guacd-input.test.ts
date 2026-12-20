import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import {
  DISPLAY_MAX_PAYLOAD,
  Parser,
} from "../../../features/remote-desktop/engine/protocol.js";
import { filterGuacdInput } from "../../../features/remote-desktop/guacd-input.js";
import { createGuacamoleServer } from "../../../features/remote-desktop/guacamole-server.js";
import { RemoteSessions } from "../../../features/remote-desktop/sessions.js";
import { GuacamoleTokenService } from "../../../features/remote-desktop/token-service.js";

const MOUSE = "5.mouse,1.1,1.2,1.0;";

describe("filterGuacdInput", () => {
  it("keeps what a browser sends and drops handshake and unknown opcodes", () => {
    const parser = new Parser();
    expect(
      filterGuacdInput(
        parser,
        `6.select,3.rdp;7.connect,1.x;${MOUSE}5.bogus;4.sync,1.1;`,
        false,
      ),
    ).toBe(`${MOUSE}4.sync,1.1;`);
  });

  it("drops input hidden after an allowed opcode for read-only viewers", () => {
    const parser = new Parser();
    expect(
      filterGuacdInput(
        parser,
        `4.sync,1.1;${MOUSE}3.key,2.97,1.1;9.clipboard,1.0,10.text/plain;4.file,1.1,1.a,1.b;`,
        true,
      ),
    ).toBe("4.sync,1.1;");
  });

  it("waits for the rest of a split instruction and refuses bad text", () => {
    const parser = new Parser();
    expect(filterGuacdInput(parser, "5.mouse,1.1", false)).toBe("");
    expect(filterGuacdInput(parser, ",1.2,1.0;", false)).toBe(MOUSE);
    expect(filterGuacdInput(new Parser(), "x.y;", false)).toBeNull();
  });
});

/** A guacd that finishes the handshake and keeps what arrives after it. */
async function fakeGuacd() {
  const received: string[] = [];
  const server = net.createServer((socket) => {
    const parser = new Parser();
    let ready = false;
    socket.on("data", (data) => {
      for (const { opcode, args } of parser.receive(data.toString())) {
        if (ready) received.push(opcode);
        else if (opcode === "select") socket.write("4.args,13.VERSION_1_5_0;");
        else if (opcode === "connect") {
          ready = true;
          socket.write("5.ready,4.$abc;");
        }
        void args;
      }
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return { server, received };
}

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanup.splice(0)) c();
});

async function setup() {
  const guacd = await fakeGuacd();
  const tokens = new GuacamoleTokenService();
  const guac = createGuacamoleServer({
    log: log as never,
    tokens,
    sessions: new RemoteSessions(),
    guacd: () => ({
      host: "127.0.0.1",
      port: (guacd.server.address() as AddressInfo).port,
    }),
    recordings: async () => null,
    asUser: (_user, fn) => fn(),
  });
  const web = http.createServer();
  web.on("upgrade", (request, socket, head) => {
    const raw = new URL(request.url ?? "/", "http://x").searchParams.get(
      "token",
    );
    const token = raw ? tokens.decryptToken(raw) : null;
    if (token) guac.handleUpgrade(request, socket, head, token);
    else socket.destroy();
  });
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", () => r()));
  cleanup.push(() => {
    guac.close();
    web.close();
    guacd.server.close();
  });
  const open = async (token: string) => {
    const port = (web.address() as AddressInfo).port;
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/display?token=${encodeURIComponent(token)}`,
    );
    cleanup.push(() => ws.terminate());
    await new Promise((r, j) => ws.once("open", r).once("error", j));
    return ws;
  };
  return { tokens, guacd, open };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++)
    await new Promise((r) => setTimeout(r, 10));
};

describe("guacd display socket", () => {
  it("passes a viewer's sync but not its input", async () => {
    const { tokens, guacd, open } = await setup();
    const ws = await open(tokens.createJoinToken("$abc", true));
    ws.send(`4.sync,1.1;${MOUSE}3.key,2.97,1.1;`);
    ws.send("3.nop;");
    await until(() => guacd.received.includes("nop"));
    expect(guacd.received).toEqual(["sync", "nop"]);
  });

  it("passes input from the owner but no second handshake", async () => {
    const { tokens, guacd, open } = await setup();
    const ws = await open(tokens.createRdpToken("h", "u", "p"));
    ws.send(`6.select,3.rdp;${MOUSE}`);
    ws.send("3.nop;");
    await until(() => guacd.received.includes("nop"));
    expect(guacd.received).toEqual(["mouse", "nop"]);
  });

  it("closes the socket on a message over the cap", async () => {
    const { tokens, open } = await setup();
    const ws = await open(tokens.createRdpToken("h", "u", "p"));
    const closed = new Promise<number>((r) => ws.once("close", r));
    ws.send("x".repeat(DISPLAY_MAX_PAYLOAD + 1));
    expect(await closed).toBe(1009);
  });
});
