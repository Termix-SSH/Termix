import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();

export async function measureStart(container, url) {
  if (docker("inspect", "-f", "{{.State.Running}}", container) === "true")
    docker("stop", container);
  const start = performance.now();
  docker("start", container);
  while (performance.now() - start < 60_000) {
    try {
      if (
        (
          await fetch(new URL("/health", url), {
            signal: AbortSignal.timeout(2000),
          })
        ).ok
      )
        return Math.round(performance.now() - start);
    } catch {
      // nginx or the backend is still starting.
    }
    await sleep(50);
  }
  throw new Error("Server did not answer /health");
}

// The files in the image. Docker's image Size depends on its store: the
// containerd store also counts the compressed download kept next to them.
export function imageMb(image) {
  const bytes = docker(
    "run",
    "--rm",
    "--network",
    "none",
    "--entrypoint",
    "du",
    image,
    "-sxb",
    "/",
  ).split(/\s/)[0];
  return Math.ceil(Number(bytes) / 1048576);
}

export async function medianMemory(container, samples = 12) {
  const pid = docker("inspect", "-f", "{{.State.Pid}}", container);
  const group = readFileSync(`/proc/${pid}/cgroup`, "utf8").match(
    /^0::(.+)$/m,
  )[1];
  const dir = path.join("/sys/fs/cgroup", group);
  const workingSet = [];
  const rss = [];
  for (let i = 0; i < samples; i++) {
    if (i) await sleep(5000);
    const current = Number(
      readFileSync(path.join(dir, "memory.current"), "utf8"),
    );
    const stat = readFileSync(path.join(dir, "memory.stat"), "utf8");
    const inactive = Number(/^inactive_file (\d+)$/m.exec(stat)[1]);
    workingSet.push((current - inactive) / 1048576);
    const pids = readFileSync(path.join(dir, "cgroup.procs"), "utf8")
      .trim()
      .split(/\s+/);
    let kb = 0;
    for (const pid of pids) {
      try {
        const status = readFileSync(`/proc/${pid}/status`, "utf8");
        kb += Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1] ?? 0);
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
      }
    }
    rss.push(kb / 1024);
  }
  function median(values) {
    values.sort((a, b) => a - b);
    return Math.round(values[Math.floor(values.length / 2)]);
  }
  return { workingSet: median(workingSet), rss: median(rss) };
}

/** Opens SSH over the terminal socket: the given hosts, or 3 of the 100. */
export async function openTerminals(page, picked = null) {
  return page.evaluateHandle(async (picked) => {
    const sessions = [];
    let hosts = picked;
    if (!hosts) {
      hosts = await (await fetch("/host/db/host")).json();
      if (!Array.isArray(hosts) || hosts.length !== 100)
        throw new Error("Expected 100 hosts");
      hosts = hosts.slice(0, 3);
    }
    for (const { id, ip, port, username } of hosts) {
      await new Promise((resolve, reject) => {
        const socket = new WebSocket(
          new URL(
            "/plugin-ws/ssh-terminal/terminal",
            location.href.replace(/^http/, "ws"),
          ),
        );
        sessions.push(socket);
        socket.onclose = () => reject(new Error("SSH socket closed"));
        const timeout = setTimeout(
          () => reject(new Error("SSH timed out")),
          45000,
        );
        socket.onopen = () =>
          socket.send(
            JSON.stringify({
              type: "connectToHost",
              data: {
                cols: 80,
                rows: 24,
                hostConfig: { id, ip, port, username },
              },
            }),
          );
        socket.onerror = () => reject(new Error("SSH socket failed"));
        let sent = false;
        let output = "";
        socket.onmessage = ({ data }) => {
          const msg = JSON.parse(data);
          if (msg.type === "host_key_verification_required")
            socket.send(
              JSON.stringify({
                type: "host_key_verification_response",
                data: { action: "accept", fingerprint: msg.data.fingerprint },
              }),
            );
          if (msg.type === "error") reject(new Error("SSH connection failed"));
          if (!sent && msg.type === "connected") {
            sent = true;
            socket.send(
              JSON.stringify({ type: "input", data: "echo $((17*29))\r" }),
            );
          }
          if (msg.type === "data") {
            output = (output + msg.data).slice(-4096);
            if (output.includes("493")) {
              clearTimeout(timeout);
              resolve();
            }
          }
        };
      });
    }
    return sessions;
  }, picked);
}

export async function checkTerminals(sessions) {
  await sessions.evaluate(async (sockets) => {
    await Promise.all(
      sockets.map(
        (socket) =>
          new Promise((resolve, reject) => {
            const timeout = setTimeout(
              () => reject(new Error("SSH stopped answering")),
              10000,
            );
            let output = "";
            socket.onmessage = ({ data }) => {
              const message = JSON.parse(data);
              if (message.type === "data")
                output = (output + message.data).slice(-4096);
              if (output.includes("629")) {
                clearTimeout(timeout);
                socket.send(JSON.stringify({ type: "disconnect" }));
                socket.close();
                resolve();
              }
            };
            socket.onclose = () => reject(new Error("SSH socket closed"));
            socket.send(
              JSON.stringify({ type: "input", data: "echo $((17*37))\r" }),
            );
          }),
      ),
    );
  });
}
