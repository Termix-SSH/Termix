/** A hostile Moonlight Web server behind the saved address. */
import assert from "node:assert";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll } from "vitest";
import * as fc from "fast-check";
import { fuzz, hostile } from "../../../fuzz/harness.js";
import { createMoonlightClient } from "../../../../features/remote-desktop/moonlight/client.js";

let answer = Buffer.alloc(0);
const server = http.createServer((req, res) => {
  req.resume();
  if (req.url === "/api/login") {
    res.setHeader("set-cookie", "mlSession=token; Path=/");
    res.end();
    return;
  }
  const half = answer.length >> 1;
  res.write(answer.subarray(0, half));
  res.end(answer.subarray(half));
});

beforeAll(
  () => new Promise<void>((done) => server.listen(0, "127.0.0.1", done)),
);
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

const row = fc.record(
  {
    host_id: fc.oneof(fc.nat({ max: 9 }), fc.jsonValue()),
    owner: fc.constantFrom("Global", "me", null),
    name: fc.jsonValue(),
    address: fc.jsonValue(),
    http_port: fc.jsonValue(),
    paired: fc.constantFrom("Paired", "NotPaired", 1),
    server_state: fc.jsonValue(),
  },
  { requiredKeys: [] },
);
const line = fc.oneof(
  row,
  fc.record({
    hosts: fc.array(fc.oneof(row, fc.jsonValue()), { maxLength: 5 }),
  }),
  fc.record({ host: fc.oneof(row, fc.jsonValue()) }),
  fc.record({ apps: fc.array(fc.jsonValue(), { maxLength: 5 }) }),
  fc.record({ Pin: fc.jsonValue() }),
  fc.record({ Paired: fc.jsonValue() }),
  fc.jsonValue(),
);

fuzz({
  name: "moonlight-answers",
  input: hostile(
    [
      '{"hosts":[{"host_id":5,"owner":"Global","name":"gaming","paired":"Paired","server_state":null}]}\n' +
        '{"host_id":5,"name":"gaming","server_state":"Free"}\n',
      '{"host":{"host_id":5,"address":"10.0.0.9","http_port":47989}}',
      '{"apps":[{"app_id":1,"title":"Desktop"}]}',
      '{"Pin":"1234"}\n{"Paired":{}}\n',
    ],
    {
      make: fc
        .array(line, { maxLength: 5 })
        .map((lines) =>
          Buffer.from(lines.map((l) => JSON.stringify(l)).join("\n")),
        ),
      words: ["null", "\n", "[]", "{}", "1e999", '"'],
    },
  ),
  errors: ["MoonlightError"],
  limitMs: 5000,
  async run(input) {
    answer = input;
    const { port } = server.address() as AddressInfo;
    const client = createMoonlightClient(() =>
      Promise.resolve({
        url: `http://127.0.0.1:${port}`,
        username: "termix",
        password: "secret",
        ignoreCert: false,
      }),
    );
    // Each reader sees the same bytes, so one that gives up hides none.
    const results = await Promise.allSettled([
      client.listHosts().then((hosts) => {
        for (const host of hosts) {
          assert(Number.isInteger(host.id));
          assert(typeof host.name === "string");
          assert(typeof host.address === "string");
        }
      }),
      client.listApps(5).then((apps) => {
        for (const app of apps) assert(typeof app.title === "string");
      }),
      client.pair(5, new AbortController().signal).then(async (pairing) => {
        assert(pairing.pin.length > 0);
        assert(typeof (await pairing.result) === "boolean");
      }),
    ]);
    for (const result of results) {
      if (result.status === "fulfilled") continue;
      if ((result.reason as Error).name !== "MoonlightError") {
        throw result.reason;
      }
    }
  },
});
