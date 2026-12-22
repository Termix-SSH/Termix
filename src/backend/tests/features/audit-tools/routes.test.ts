import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/repositories/factory.js", () =>
  import("./stubs.js").then((m) => m.factory),
);
vi.mock("../../../utils/permission-manager.js", () =>
  import("./stubs.js").then((m) => m.permissionManager),
);
vi.mock("../../../utils/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);

import http from "node:http";
import { clearSettingsListeners } from "../../../plugins/settings.js";
import {
  startAuditTools,
  startCollector,
  type Collector,
  type Running,
} from "./helpers.js";
import {
  auditLog,
  closeDatabase,
  exec,
  oldEntry,
  openDatabase,
} from "./stubs.js";

let app: Running;
let collector: Collector;

beforeEach(async () => {
  await openDatabase();
  collector = await startCollector();
  app = await startAuditTools();
});

afterEach(async () => {
  await app.stop();
  clearSettingsListeners("audit-tools");
  await collector.close();
  await closeDatabase();
});

const newest = async () => {
  const page = await auditLog().listPage({ filters: {}, limit: 1, offset: 0 });
  return page.logs[0];
};
const lines = (text: string) =>
  text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

async function fill(): Promise<void> {
  await oldEntry("login", "2026-12-01 09:00:00");
  await oldEntry("login", "2026-12-01 11:30:00");
  await oldEntry("logout", "2026-12-01 12:00:00");
  await oldEntry("login", "2026-12-02 09:00:00");
}

describe("who may use it", () => {
  it.each([
    ["GET", "/export", [200, 200, 403]],
    ["GET", "/chain", [200, 200, 403]],
    ["POST", "/chain/verify", [200, 200, 403]],
    ["POST", "/chain/check-head", [400, 400, 403]],
    ["GET", "/forwarding", [200, 403, 403]],
    ["POST", "/forwarding/test", [400, 403, 403]],
  ])("%s %s", async (method, path, expected) => {
    const seen: number[] = [];
    for (const user of ["admin", "auditor", "nobody"]) {
      const response = await app.request(method, path, {
        user,
        body: method === "POST" ? {} : undefined,
      });
      await response.text();
      seen.push(response.status);
    }
    expect(seen).toEqual(expected);
  });
});

describe("export", () => {
  it("writes CSV oldest first and logs it", async () => {
    await fill();
    const response = await app.request("GET", "/export", { user: "auditor" });
    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="termix-audit-[\d-]{19}\.csv"$/,
    );
    const rows = (await response.text()).trim().split("\n");
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatch(/^id,timestamp,username,/);
    expect(rows[1]).toMatch(/^1,2026-12-01T09:00:00.000Z,system,,login,test,/);

    await vi.waitFor(async () =>
      expect(await newest()).toMatchObject({
        action: "export_audit_logs",
        userId: "auditor",
        username: "name-of-auditor",
        resourceType: "audit_log",
        success: true,
        details: '{"format":"csv","exported":4,"filters":{}}',
      }),
    );
  });

  it("follows the filters, also within one day", async () => {
    await fill();
    const get = async (query: string) =>
      lines(
        await (
          await app.request("GET", `/export?format=ndjson&${query}`)
        ).text(),
      ).map((entry) => entry.id);

    expect(await get("action=login&resourceType=test")).toEqual([1, 2, 4]);
    expect(
      await get(
        "startDate=2026-12-01T10:00:00.000Z&endDate=2026-12-01T12:00:00.000Z&success=true",
      ),
    ).toEqual([2, 3]);
    // A time with a zone counts as that moment.
    expect(
      await get("startDate=2026-12-01T06:00:00-06:00&action=logout"),
    ).toEqual([3]);
  });

  it("gives an empty file when nothing matches", async () => {
    const response = await app.request("GET", "/export?userId=ghost");
    expect(response.status).toBe(200);
    expect((await response.text()).trim().split("\n")).toHaveLength(1);
  });

  it("streams more than one batch and leaves itself out", async () => {
    await exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1203)
      INSERT INTO audit_logs (username, action, resource_type, success)
      SELECT 'system', 'bulk', 'test', 1 FROM n;
    `);
    const text = await (
      await app.request("GET", "/export?format=ndjson")
    ).text();
    const ids = lines(text).map((entry) => entry.id);
    expect(ids).toHaveLength(1203);
    expect(new Set(ids).size).toBe(1203);
  });

  it("answers a failure without details, and cuts a file that broke", async () => {
    const { AuditLogRepository } =
      await import("../../../database/repositories/audit-log-repository.js");
    await exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600)
      INSERT INTO audit_logs (username, action, resource_type, success)
      SELECT 'system', 'bulk', 'test', 1 FROM n;
    `);
    const real = AuditLogRepository.prototype.listChainBatch;
    const spy = vi.spyOn(AuditLogRepository.prototype, "listChainBatch");
    try {
      spy.mockRejectedValueOnce(new Error("disk secret"));
      const failed = await app.request("GET", "/export");
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({
        error: "Failed to export the audit log",
      });

      spy
        .mockImplementationOnce(function (this: never, ...args) {
          return real.apply(this, args);
        })
        .mockRejectedValueOnce(new Error("disk"));
      const cut = await app.request("GET", "/export");
      await expect(cut.text()).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    await vi.waitFor(async () =>
      expect(await newest()).toMatchObject({
        action: "export_audit_logs",
        success: false,
        errorMessage: "The export stopped early",
      }),
    );
  });

  it("stops when the download is cancelled", async () => {
    await exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 9000)
      INSERT INTO audit_logs (username, action, resource_type, details, success)
      SELECT 'system', 'bulk', 'test', printf('%.*c', 3000, 'x'), 1 FROM n;
    `);
    await new Promise<void>((resolve, reject) => {
      const request = http.get(
        `${app.url}/export`,
        { headers: { "x-test-user": "admin" } },
        (response) => {
          response.once("data", () => {
            request.destroy();
            resolve();
          });
        },
      );
      request.on("error", (error) =>
        (error as NodeJS.ErrnoException).code === "ECONNRESET"
          ? undefined
          : reject(error),
      );
    });
    await vi.waitFor(async () =>
      expect(await newest()).toMatchObject({
        success: false,
        errorMessage: "The download was cancelled",
      }),
    );
    const { exported } = JSON.parse((await newest()).details!);
    expect(exported).toBeLessThan(9000);
  });
});

describe("checking the log", () => {
  it("checks the chain and compares a saved hash", async () => {
    await fill();
    const verify = async () =>
      (await (await app.request("POST", "/chain/verify", { body: {} })).json())
        .result;
    const result = await verify();
    expect(result).toMatchObject({ ok: true, checked: 4, head: { id: 4 } });
    expect(
      (await (await app.request("GET", "/chain")).json()).result,
    ).toMatchObject({ ok: true, checked: 4 });

    const compare = async (body: unknown) =>
      (await app.request("POST", "/chain/check-head", { body })).json();
    expect((await compare(result.head)).result).toMatchObject({
      found: true,
      ok: true,
    });
    expect(
      (await compare({ id: 4, hash: "0".repeat(64) })).result,
    ).toMatchObject({ found: false, ok: false });
    expect(await compare({ id: 4 })).toEqual({
      error: "A head needs an id and a hash",
    });
  });
});

describe("send a test", () => {
  const send = async (body: unknown) => {
    const response = await app.request("POST", "/forwarding/test", { body });
    return { status: response.status, body: await response.json() };
  };

  it("sends one entry with the values from the form", async () => {
    expect(
      await send({ url: collector.url, token: "typed", allowPrivate: true }),
    ).toEqual({ status: 200, body: { ok: true } });
    expect(collector.requests[0].authorization).toBe("Bearer typed");
    expect(collector.entries).toEqual([
      expect.objectContaining({ id: null, action: "audit_forward_test" }),
    ]);
    const line = await newest();
    expect(line).toMatchObject({
      action: "test_audit_forwarding",
      success: true,
    });
    expect(line.details).not.toContain("typed");
  });

  it("says what is wrong", async () => {
    const body = { url: collector.url, allowPrivate: true };
    expect((await send({ url: collector.url })).body).toEqual({
      ok: false,
      error: { code: "private" },
    });
    for (const [status, code] of [
      [401, "denied"],
      [302, "status"],
      [500, "status"],
    ] as const) {
      collector.status = status;
      expect((await send(body)).body).toEqual({
        ok: false,
        error: { code, status },
      });
    }
    // Not followed, so nothing but the collector was called.
    expect(collector.requests).toHaveLength(3);
    await collector.close();
    expect((await send(body)).body.error).toEqual({ code: "unreachable" });
    collector = await startCollector();
  });

  it("always refuses the cloud metadata address", async () => {
    expect(
      (await send({ url: "http://169.254.169.254/x", allowPrivate: true }))
        .body,
    ).toEqual({ ok: false, error: { code: "private" } });
  });

  it.each(["", "ftp://siem.test/", "nope", "https://a:b@siem.test/"])(
    "refuses the address %j",
    async (url) => {
      const { status, body } = await send({ url });
      expect(status).toBe(400);
      expect(body.fields.url).toMatch(/http or https/);
    },
  );
});

describe("the saved token", () => {
  beforeEach(async () => {
    expect(
      await app.save({
        url: collector.url,
        token: "stored",
        allowPrivate: true,
      }),
    ).toEqual({});
  });

  it("is used for a test of the same server only", async () => {
    const same = await app.request("POST", "/forwarding/test", {
      body: { url: `${collector.url}/other`, allowPrivate: true },
    });
    expect(await same.json()).toEqual({ ok: true });
    expect(collector.requests.at(-1)!.authorization).toBe("Bearer stored");

    const other = await startCollector();
    try {
      const refused = await app.request("POST", "/forwarding/test", {
        body: { url: other.url, allowPrivate: true },
      });
      expect(refused.status).toBe(400);
      expect((await refused.json()).fields.token).toMatch(/again/);
      expect(other.requests).toHaveLength(0);
    } finally {
      await other.close();
    }
  });

  it("does not move to another server with a save", async () => {
    const url = "https://siem.test/in";
    expect(await app.save({ url })).toHaveProperty("token");
    expect(await app.save({ url, token: { set: true } })).toHaveProperty(
      "token",
    );
    expect(await app.save({ url, token: "" })).toEqual({});
  });

  it("does not come back for a new address after the old one was cleared", async () => {
    expect(await app.save({ url: "" })).toEqual({});
    expect(await app.save({ url: "https://siem.test/in" })).toHaveProperty(
      "token",
    );
  });

  it("must be sendable", async () => {
    expect(await app.save({ token: "a b" })).toHaveProperty("token");
    expect(await app.save({ url: "javascript:alert(1)" })).toHaveProperty(
      "url",
    );
  });
});
