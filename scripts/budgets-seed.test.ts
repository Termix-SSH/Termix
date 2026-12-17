import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";
import { expect, it } from "vitest";

it("leaves built-in features and retired plugins alone", async () => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.method + " " + req.url);
    if (req.url === "/plugin-api/telemetry/status") {
      res.end(JSON.stringify({ enabled: true }));
      return;
    }
    if (req.url === "/users/login") res.setHeader("set-cookie", "session=test");
    res.end(
      JSON.stringify(
        req.url === "/plugins"
          ? [
              {
                id: "telemetry",
                source: "builtin",
                enabled: true,
                state: "active",
              },
              { id: "old-look", enabled: false, state: "retired" },
            ]
          : {},
      ),
    );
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
    expect(requests.lastIndexOf("GET /plugins")).toBeLessThan(
      requests.indexOf("GET /plugin-api/telemetry/status"),
    );
    expect(requests).toContain("PUT /plugins/telemetry/settings/admin");
    expect(requests).not.toContain("PATCH /plugins/telemetry/state");
    expect(requests).not.toContain("PATCH /plugins/old-look/state");
    expect(stdout).toContain('"plugins":2');
  } finally {
    server.close();
  }
});
