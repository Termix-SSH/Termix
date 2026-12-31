import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { TOO_OLD_DATABASE_ERROR } from "../src/backend/database/db/upgrade-guard.js";

const require = createRequire(import.meta.url);
const { classifyBackendFailure } =
  require("../electron/backend-failure.cjs") as {
    classifyBackendFailure: (stderr: string) => {
      reason: string;
      port: number | null;
    };
  };

const EADDRINUSE_STDERR = `[2:50:37 PM] [ERROR] [DB] Port 30001 is already in use. Kill the existing process and retry. [op:http_server_port_conflict]
Error: listen EADDRINUSE: address already in use :::30001
    at Server.setupListenHandle [as _listen2] (node:net:2009:16) {
  code: 'EADDRINUSE',
  errno: -98,
  syscall: 'listen',
  address: '::',
  port: 30001
}`;

describe("classifyBackendFailure", () => {
  // Only reached for exits stopBackendServer() did not ask for, so every
  // exit is a failure the renderer has to be told about: the process is
  // gone either way, and nothing ever restarts it.
  it("identifies a port conflict and the port it happened on", () => {
    expect(classifyBackendFailure(EADDRINUSE_STDERR)).toMatchObject({
      reason: "port-in-use",
      port: 30001,
    });
  });

  it("still reports a port conflict when the buffered stderr lost the numeric port field", () => {
    expect(
      classifyBackendFailure(
        "Error: listen EADDRINUSE: address already in use :::30001",
      ),
    ).toMatchObject({ reason: "port-in-use", port: 30001 });
  });

  it("falls back to a null port when EADDRINUSE carries no parsable port", () => {
    expect(classifyBackendFailure("code: 'EADDRINUSE'")).toMatchObject({
      reason: "port-in-use",
      port: null,
    });
  });

  it("identifies an old database the backend refused to open", () => {
    const stderr = `[ERROR] [SYSTEM] Failed to initialize backend services [op:startup_failed]
Error: ${TOO_OLD_DATABASE_ERROR}
    at assertDatabaseNotTooOld (upgrade-guard.js:14:11)`;
    expect(classifyBackendFailure(stderr)).toMatchObject({
      reason: "old-database",
      port: null,
    });
  });

  it("reports a crash for any other non-zero exit", () => {
    expect(classifyBackendFailure("TypeError: boom")).toMatchObject({
      reason: "crashed",
      port: null,
    });
  });

  it("reports a crash for a signal kill, which leaves no stderr at all", () => {
    expect(classifyBackendFailure("")).toMatchObject({
      reason: "crashed",
      port: null,
    });
  });
});
