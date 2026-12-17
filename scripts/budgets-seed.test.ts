import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";
import { expect, it } from "vitest";

it("adds 100 hosts without changing plugin state", async () => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.method + " " + req.url);
    if (req.url === "/users/login") res.setHeader("set-cookie", "session=test");
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("missing port");
    const { stdout } = await promisify(execFile)(process.execPath, [
      "scripts/budgets/seed.mjs",
      "--url",
      "http://127.0.0.1:" + address.port,
      "--timeout",
      "1000",
    ]);
    expect(requests.filter((r) => r === "POST /host/db/host")).toHaveLength(
      100,
    );
    expect(requests.some((r) => r.includes("/plugins"))).toBe(false);
    expect(stdout).toContain('"hosts":100');
  } finally {
    server.close();
  }
});
