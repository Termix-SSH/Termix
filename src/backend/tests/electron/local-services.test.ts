import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeElectron, fakeState } from "./fake-electron";

const { createBackendService, findBackendPort } = createRequire(
  import.meta.url,
)("../../../../electron/local-services.cjs");

function service(
  options: { isDev?: boolean; entry?: boolean; app?: string } = {},
) {
  const electron = fakeElectron();
  const appRoot = path.join(electron.userData, options.app ?? "app");
  if (options.entry !== false) {
    const dir = path.join(appRoot, "dist/backend/backend");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "starter.js"), "");
  }
  const onRequest = vi.fn();
  const findRuntime = vi.fn(() => ({ node: "/verified/node" }));
  const log = vi.fn();
  const backend = createBackendService({
    electron,
    state: fakeState({ backendPort: 30009 }),
    appRoot,
    isDev: options.isDev ?? false,
    launchSecret: "launch-secret",
    onRequest,
    log,
    findRuntime,
  });
  const dataDir = path.join(electron.userData, "server-data");
  return { electron, backend, onRequest, findRuntime, log, dataDir };
}

function started() {
  const h = service();
  const ready = h.backend.start() as Promise<boolean>;
  const settled = vi.fn();
  void ready.then(settled);
  const child = h.electron.backends[0];
  const [entry, , options] = h.electron.utilityProcess.fork.mock
    .calls[0] as unknown as [
    string,
    string[],
    { env: Record<string, string>; execArgv: string[] },
  ];
  return { ...h, ready, settled, child, entry, options };
}

afterEach(() => vi.useRealTimers());

describe("the embedded backend's start", () => {
  it("checks the bundled Node once", () => {
    const { backend, findRuntime } = service();
    expect(backend.bundledNode()).toBe("/verified/node");
    expect(backend.bundledNode()).toBe("/verified/node");
    expect(findRuntime).toHaveBeenCalledOnce();
  });

  it("hands the backend this launch's secret, its port and data folder", () => {
    const { options, dataDir } = started();
    expect(options.env).toMatchObject({
      TERMIX_DESKTOP_LAUNCH_SECRET: "launch-secret",
      PORT: "30009",
      DATA_DIR: dataDir,
      ELECTRON_EMBEDDED: "true",
      TERMIX_CONVERSION_NODE: "",
      VERSION: "27.1.0",
    });
    expect(options.execArgv).toEqual(["--disable-sigusr1"]);
  });

  it("runs from the asar with a real folder as its working directory", () => {
    const h = service({ app: "app.asar" });
    void h.backend.start();
    const [entry, , options] = h.electron.utilityProcess.fork.mock
      .calls[0] as unknown as [string, string[], { cwd: string }];
    const inApp = "dist/backend/backend";
    const { userData } = h.electron;
    expect(entry).toBe(path.join(userData, "app.asar", inApp, "starter.js"));
    expect(options.cwd).toBe(path.join(userData, "app.asar.unpacked", inApp));
  });

  it("passes the verified runtime for a legacy database conversion only", () => {
    const h = service();
    fs.mkdirSync(h.dataDir, { recursive: true });
    const old = path.join(h.dataDir, "db.sqlite.encrypted");
    fs.writeFileSync(old, "");
    const conversionNode = () => {
      void h.backend.start();
      const call = h.electron.utilityProcess.fork.mock.calls.at(
        -1,
      ) as unknown[];
      return (call[2] as { env: Record<string, string> }).env
        .TERMIX_CONVERSION_NODE;
    };
    expect(conversionNode()).toBe("/verified/node");
    fs.writeFileSync(path.join(h.dataDir, "db.sqlite.pages"), "");
    expect(conversionNode()).toBe("");
    const { size, mtimeMs } = fs.statSync(old);
    fs.writeFileSync(
      path.join(h.dataDir, "db.sqlite.pages.source"),
      JSON.stringify({ size, mtimeMs }),
    );
    expect(conversionNode()).toBe("");
    // 26.12 ran again and saved, so it is converted once more.
    fs.writeFileSync(old, "newer");
    expect(conversionNode()).toBe("/verified/node");
  });

  it("is up at once on the ready message, without any success log", async () => {
    vi.useFakeTimers();
    const { child, ready } = started();
    child.emit("message", { type: "backend-ready" });
    await expect(ready).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not mistake another request for readiness", async () => {
    vi.useFakeTimers();
    const { child, settled, onRequest } = started();
    const request = { type: "backend-request", channel: "sync-proxy-config" };
    child.emit("message", request);
    await Promise.resolve();
    expect(onRequest).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ pid: 123 }),
    );
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(settled).toHaveBeenCalledWith(true);
  });

  it("remembers when the backend has listed its plugins", async () => {
    const { child, backend, onRequest } = started();
    child.emit("message", { type: "backend-ready" });
    expect(backend.status()).toMatchObject({
      running: true,
      pluginsListed: false,
      failure: null,
    });
    onRequest.mockClear();
    child.emit("message", { type: "plugins-listed" });
    expect(backend.status().pluginsListed).toBe(true);
    expect(onRequest).not.toHaveBeenCalled();
  });

  it("takes the success log too, and only the first signal", async () => {
    vi.useFakeTimers();
    const { child, ready } = started();
    child.stdout.emit(
      "data",
      Buffer.from("Termix backend started successfully"),
    );
    child.emit("message", { type: "backend-ready" });
    await expect(ready).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["exit", "error"])(
    "reports %s before readiness as a failed start",
    async (event) => {
      vi.useFakeTimers();
      const { child, ready, backend } = started();
      child.emit(event, event === "exit" ? 1 : new Error("spawn failed"));
      await expect(ready).resolves.toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      expect(backend.status()).toMatchObject({
        running: false,
        failure: { reason: "crashed" },
      });
    },
  );

  it("says why a crash happened, also long after the start", () => {
    const { child, backend } = started();
    child.emit("message", { type: "backend-ready" });
    child.stderr.emit(
      "data",
      Buffer.from("Error: listen EADDRINUSE: address already in use :::30009"),
    );
    child.emit("exit", 1);
    expect(backend.status().failure).toMatchObject({ reason: "port-in-use" });
  });

  it("starts the backend again when it leaves for a restart", () => {
    const { child, backend, electron } = started();
    child.emit("message", { type: "backend-ready" });
    child.emit("exit", 75);
    expect(electron.utilityProcess.fork).toHaveBeenCalledTimes(2);
    expect(backend.status()).toMatchObject({ running: true, failure: null });
  });

  it("starts the backend again when it crashes later on", () => {
    vi.useFakeTimers();
    const { child, backend, electron } = started();
    child.emit("message", { type: "backend-ready" });
    vi.advanceTimersByTime(61_000);
    child.emit("exit", 1);
    expect(electron.utilityProcess.fork).toHaveBeenCalledTimes(2);
    expect(backend.status()).toMatchObject({ running: true, failure: null });
    // One that dies right after stays down and says why.
    electron.backends[1].emit("exit", 1);
    expect(electron.utilityProcess.fork).toHaveBeenCalledTimes(2);
    expect(backend.status()).toMatchObject({
      running: false,
      failure: { reason: "crashed" },
    });
  });

  it("says when the data folder can not be used", async () => {
    const { backend, electron, dataDir } = service();
    // A file where the folder belongs fails for every user, also root.
    fs.writeFileSync(dataDir, "");
    await expect(backend.start()).resolves.toBe(false);
    expect(electron.utilityProcess.fork).not.toHaveBeenCalled();
    expect(backend.status()).toMatchObject({
      running: false,
      failure: {
        reason: "data-folder",
        lines: [expect.stringContaining("server-data")],
      },
    });
  });

  it("says when the backend process can not be made", async () => {
    const { backend, electron } = service();
    electron.utilityProcess.fork.mockImplementationOnce(() => {
      throw new Error("no memory");
    });
    await expect(backend.start()).resolves.toBe(false);
    expect(backend.status().failure).toMatchObject({
      reason: "crashed",
      lines: ["no memory"],
    });
  });

  it("fails at once when the backend is missing", async () => {
    const { backend, electron } = service({ entry: false });
    await expect(backend.start()).resolves.toBe(false);
    expect(electron.utilityProcess.fork).not.toHaveBeenCalled();
    expect(backend.status().failure).toEqual({ reason: "crashed", port: null });
  });

  it("notes the pid, and forgets it when the backend is gone", () => {
    const { child, electron } = started();
    const file = path.join(electron.userData, "backend.pid");
    child.emit("spawn");
    expect(fs.readFileSync(file, "utf8")).toBe("123");
    child.emit("exit", 0);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("does not end a program that got the pid of the old backend", async () => {
    const h = service();
    const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e3)"]);
    const file = path.join(h.electron.userData, "backend.pid");
    fs.writeFileSync(file, String(other.pid));
    void h.backend.start();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(other.signalCode).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
    other.kill();
  });

  it("says nothing about the dev runner's backend", () => {
    expect(service({ isDev: true }).backend.status()).toMatchObject({
      pluginsListed: null,
      dataDir: null,
    });
  });
});

describe("quitting", () => {
  it("holds the quit until the backend is gone, then quits", async () => {
    const { backend, child, electron } = started();
    const first = { preventDefault: vi.fn() };
    backend.holdQuit(first);
    expect(first.preventDefault).toHaveBeenCalledOnce();
    expect(electron.app.quit).not.toHaveBeenCalled();
    // A second quit meanwhile waits for the same stop.
    const again = { preventDefault: vi.fn() };
    backend.holdQuit(again);
    expect(again.preventDefault).toHaveBeenCalledOnce();

    child.emit("exit", 0);
    await vi.waitFor(() => expect(electron.app.quit).toHaveBeenCalledOnce());
    // The app asked for it, so it is not a crash.
    expect(backend.status().failure).toBeNull();

    const last = { preventDefault: vi.fn() };
    backend.holdQuit(last);
    expect(last.preventDefault).not.toHaveBeenCalled();
  });

  it("lets the app go when there is no backend", async () => {
    const { backend } = service();
    const event = { preventDefault: vi.fn() };
    backend.holdQuit(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    await expect(backend.stop()).resolves.toBeUndefined();
  });
});

describe("findBackendPort", () => {
  it("moves to a free port when another program has the usual one", async () => {
    const other = net.createServer();
    await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
    const { port } = other.address() as net.AddressInfo;
    const log = vi.fn();
    try {
      const found = await findBackendPort(log, port);
      expect(found).not.toBe(port);
      expect(found).toBeGreaterThan(0);
      expect(log).toHaveBeenCalledOnce();
    } finally {
      await new Promise((done) => other.close(done));
    }
    expect(await findBackendPort(log, port)).toBe(port);
  });
});
