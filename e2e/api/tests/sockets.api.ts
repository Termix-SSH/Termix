// The sockets that are not a terminal: each connects, does its job and closes.
import { duplexPair } from "node:stream";
import { Client as SshClient } from "ssh2";
import { base, other, unique, user } from "./helpers/client.ts";
import { target } from "./helpers/env.ts";
import { makeHost, openTerminal, sshHost } from "./helpers/hosts.ts";
import { leavesNothingOpen } from "./helpers/server.ts";
import { closeHost, onHost } from "./helpers/ssh.ts";
import { Socket } from "./helpers/socket.ts";

afterAll(closeHost);

const open = (path: string, client = user()) =>
  Socket.open(`/plugin-ws${path}`, client.token);

async function closes(socket: Socket, code: number): Promise<string> {
  await expect.poll(() => socket.closed?.code, { timeout: 30_000 }).toBe(code);
  return socket.closed!.reason;
}

describe("the SSH relay", () => {
  it("carries a whole SSH login for a linked desktop", async () => {
    const host = await sshHost();
    await leavesNothingOpen(async () => {
      const socket = await open(`/core/ssh-relay?hostId=${host.id}`);
      const [near, far] = duplexPair();
      socket.ws.on("message", (data: Buffer) => far.write(data));
      far.on("data", (chunk) => socket.ws.send(chunk));
      const ssh = new SshClient();
      const out = await new Promise<string>((resolve, reject) => {
        ssh
          .on("error", reject)
          .on("ready", () =>
            ssh.exec("echo through the relay", (error, stream) => {
              if (error) return reject(error);
              stream.on("data", (chunk: Buffer) => resolve(String(chunk)));
            }),
          )
          .connect({
            sock: near,
            username: target.user,
            password: target.password,
          });
      });
      expect(out.trim()).toBe("through the relay");
      ssh.end();
      await socket.close();
    });
  });

  it("refuses a missing host and someone else's", async () => {
    await closes(await open("/core/ssh-relay"), 1008);
    const host = await sshHost();
    await closes(
      await open(`/core/ssh-relay?hostId=${host.id}`, other()),
      1008,
    );
  });
});

describe("the remote desktop display", () => {
  const API = "/plugin-api/remote-desktop";
  const display = (token: string) =>
    Socket.open(
      `/plugin-ws/remote-desktop/display?token=${encodeURIComponent(token)}&width=800&height=600&dpi=96`,
      null,
      { protocols: ["guacamole"] },
    );

  it("shows a VNC screen, once per token", async () => {
    const host = await makeHost(user(), {
      name: unique("screen"),
      enableVnc: true,
      vncPort: target.vncPort,
      vncUser: target.user,
      vncPassword: target.vncPassword,
    });
    await user().put(`/plugins/remote-desktop/settings/host/${host.id}`, {
      enableVnc: true,
      vncPort: target.vncPort,
    });
    await leavesNothingOpen(async () => {
      const { token, termixConnectId } = await user().post(
        `${API}/connect-host/${host.id}`,
        { protocol: "vnc" },
      );
      const running = async () =>
        (await user().get(`${API}/connection/${termixConnectId}`))
          .guacamoleConnectionId;
      const screen = await display(token);
      await screen.until("a picture", () =>
        /4\.size,.*4\.sync,/s.test(screen.text),
      );
      expect(screen.text).not.toContain("5.error,");
      expect(await running()).toEqual(expect.any(String));
      await expect(display(token)).rejects.toThrow("401");
      await screen.close();
      await expect.poll(running, { timeout: 15_000 }).toBeNull();
    });
    await user().delete(`/host/db/host/${host.id}`);
  });

  it("refuses a token it did not make", async () => {
    await expect(display("nonsense")).rejects.toThrow("401");
  });
});

describe("client tunnels", () => {
  const PATH = "/tunnels/c2s/stream";
  const tunnel = async (extra: object = {}) => ({
    scope: "c2s",
    mode: "local",
    name: unique("c2s"),
    sourceHostId: (await sshHost()).id,
    endpointPort: target.port,
    ...extra,
  });

  it.each(["local", "dynamic"])("reaches a %s target", async (mode) => {
    await leavesNothingOpen(async () => {
      const socket = await open(PATH);
      socket.send({
        type: "open",
        tunnelConfig: await tunnel({ mode }),
        targetHost: "127.0.0.1",
        targetPort: target.port,
      });
      await socket.next("ready");
      await socket.until("an SSH greeting", () =>
        Buffer.concat(socket.frames).toString().startsWith("SSH-2.0"),
      );
      await socket.close();
    });
  });

  it("brings a connection on the host back to the desktop", async () => {
    await leavesNothingOpen(async () => {
      const socket = await open(PATH);
      const sourcePort = 20_000 + Math.floor(Math.random() * 10_000);
      socket.send({
        type: "open",
        tunnelConfig: await tunnel({ mode: "remote", sourcePort }),
      });
      await socket.next("ready");
      const answer = onHost(
        `bash -c 'exec 3<>/dev/tcp/127.0.0.1/${sourcePort}; echo hi >&3; head -n1 <&3'`,
      );
      const { streamId } = await socket.next("connection");
      const { data } = await socket.next("data");
      expect(Buffer.from(data, "base64").toString()).toBe("hi\n");
      socket.send({
        type: "data",
        streamId,
        data: Buffer.from("back\n").toString("base64"),
      });
      expect(await answer).toBe("back");
      await socket.close();
    });
  });

  it("tests a tunnel, and says why one fails", async () => {
    await leavesNothingOpen(async () => {
      const good = await open(PATH);
      good.send({ type: "test", tunnelConfig: await tunnel() });
      await good.next("ready");
      await good.close();
      const bad = await open(PATH);
      bad.send({
        type: "test",
        tunnelConfig: await tunnel({ endpointPort: 1 }),
      });
      expect((await bad.next("error")).error).toContain("127.0.0.1:1");
      const theirs = await open(PATH, other());
      theirs.send({ type: "open", tunnelConfig: await tunnel() });
      expect((await theirs.next("error")).error).toContain("Access denied");
    });
  });
});

describe("a recording sent by the page", () => {
  it("is saved with what the page showed", async () => {
    const name = unique("serial");
    const socket = await open("/session-recording/upload");
    socket.send({ type: "start", target: name, cols: 80, rows: 24 });
    await socket.next("recording");
    socket.send({ type: "record", on: true });
    await socket.until("a running recording", () =>
      socket.messages.some((m) => m.type === "recording" && m.active),
    );
    socket.send({ type: "output", data: "hello from the port\r\n" });
    socket.send({ type: "resize", cols: 100, rows: 30 });
    socket.send({ type: "input", data: "x" });
    socket.send({ type: "end" });
    await closes(socket, 1000);
    const saved = async () =>
      JSON.stringify(
        await user().get("/plugin-api/session-recording"),
      ).includes(name);
    await expect.poll(saved, { timeout: 15_000 }).toBe(true);
    const { logs } = await user().get("/plugin-api/session-recording");
    const { id } = logs.find((log) => JSON.stringify(log).includes(name));
    const one = `/plugin-api/session-recording/${id}`;
    expect(await user().get(one)).toMatchObject({ log: { id } });
    await user().get(`${one}/index`);
  });
});

/** A page with an echo socket, for the test host. It ends by itself. */
const PAGE = String.raw`
import socket, hashlib, base64, threading, os
server = socket.create_server(("127.0.0.1", 0))
print(server.getsockname()[1], flush=True)
def serve(c):
    head = b""
    while b"\r\n\r\n" not in head:
        part = c.recv(4096)
        if not part: return
        head += part
    key = [l.split(b": ")[1] for l in head.split(b"\r\n") if l.lower().startswith(b"sec-websocket-key")]
    if not key:
        c.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 14\r\nConnection: close\r\n\r\n<p>my page</p>")
        return c.close()
    accept = base64.b64encode(hashlib.sha1(key[0] + b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest())
    c.sendall(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + b"\r\n\r\n")
    f = c.makefile("rb")
    a = f.read(6)
    n = a[1] & 127
    text = bytes(b ^ a[2 + i % 4] for i, b in enumerate(f.read(n)))
    c.sendall(bytes([0x81, n]) + text)
    c.recv(1)
threading.Timer(120, lambda: os._exit(0)).start()
while True:
    c, _ = server.accept()
    threading.Thread(target=serve, args=(c,), daemon=True).start()
`;

describe("a host's web page", () => {
  const API = "/plugin-api/web-endpoint";

  it("opens over SSH, with its own socket", async () => {
    const file = `/tmp/${unique("page")}.py`;
    const code = Buffer.from(PAGE).toString("base64");
    await onHost(`echo ${code} | base64 -d > ${file}`);
    const port = Number(
      await onHost(
        `setsid python3 ${file} > ${file}.port 2>&1 < /dev/null & sleep 1; cat ${file}.port`,
      ),
    );
    expect(port).toBeGreaterThan(0);
    const host = await makeHost(user(), { name: unique("web") });
    const terminal = await openTerminal(user(), host);
    terminal.send({ type: "disconnect" });
    await terminal.close();
    const endpoint = {
      id: "page",
      label: "Page",
      scheme: "http",
      port,
      path: "/",
      access: "tunnel",
      render: "embedded",
    };
    try {
      await user().put(`/plugins/web-endpoint/settings/host/${host.id}`, {
        enableWebUi: true,
        webUiConfig: { endpoints: [endpoint] },
      });
      const launch = { hostId: host.id, endpointId: "page", base: API };
      const page = await user().post(`${API}/launch`, launch);
      expect(page).toMatchObject({
        mode: "page",
        ticket: expect.any(String),
        path: expect.any(String),
        start: "/",
      });
      await user().want(404, "POST", `${API}/launch`, {
        body: { ...launch, endpointId: "other" },
      });
      await user().want(400, "POST", `${API}/launch`, { body: {} });
      const html = await fetch(`${base()}${API}${page.path}/`);
      expect(await html.text()).toContain("my page");
      const at = (ticket: string) =>
        `/plugin-ws/web-endpoint/socket?ticket=${ticket}&path=${encodeURIComponent("/live")}`;
      const echo = await Socket.open(at(page.ticket), null);
      echo.ws.send("ping");
      await echo.until("the echo", () => echo.text === "ping");
      await echo.close();
      await expect(Socket.open(at("nope"), null)).rejects.toThrow();
    } finally {
      await user().delete(`/host/db/host/${host.id}`);
      await onHost(`pkill -f '[p]ython3 ${file}'; rm -f ${file} ${file}.port`);
    }
  });
});

describe("sockets that need something this host lacks", () => {
  it("says a host without Proxmox has no guests", async () => {
    const host = await sshHost();
    await leavesNothingOpen(async () => {
      const socket = await open("/proxmox/console");
      socket.send({
        type: "connect",
        data: { hostId: host.id, vmid: 100, kind: "shell", cols: 80, rows: 24 },
      });
      await socket.next("error");
      await socket.close();
    });
  });

  it("refuses a Moonlight stream without a launch", async () => {
    await expect(
      Socket.open(
        "/plugin-ws/remote-desktop/moonlight/web/api/host/stream/web_socket?ticket=nope",
        null,
      ),
    ).rejects.toThrow();
  });
});

describe("sockets of the desktop app's own server", () => {
  it.each([
    "/serial/console",
    "/ssh-terminal/local-terminal?cols=80&rows=24",
    "/file-manager/local-events",
  ])("%s is refused on a server", async (path) => {
    expect(await closes(await open(path), 1008)).toBe("Desktop only");
  });
});
