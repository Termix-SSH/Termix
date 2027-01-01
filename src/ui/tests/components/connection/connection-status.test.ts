import { describe, it, expect, vi } from "vitest";
import {
  connectionReasonCode,
  waitsForPerson,
} from "../../../components/connection/connection-reason";
import {
  connectionReason,
  connectionStage,
  connectionTarget,
  editHostAction,
} from "../../../components/connection/connection-status";
import { HOST_LOGIN_REQUIRED_MESSAGE } from "../../../../backend/features/shared/host-identity";
import type { LogEntry } from "@/types/connection-log";

function line(stage: string, type: LogEntry["type"] = "info"): LogEntry {
  return {
    id: stage,
    timestamp: new Date(0),
    type,
    stage: stage as LogEntry["stage"],
    message: stage,
  };
}

describe("connectionStage", () => {
  it("reads the newest stage it knows, for every tool", () => {
    expect(connectionStage([line("dns")])).toBe("resolving");
    expect(connectionStage([line("dns"), line("tcp")])).toBe("connecting");
    expect(connectionStage([line("tcp"), line("wake")])).toBe("waking");
    expect(connectionStage([line("tcp"), line("auth")])).toBe("signingIn");
    expect(connectionStage([line("auth"), line("connected")])).toBe("opening");
    expect(connectionStage([line("guac_token")])).toBe("connecting");
    expect(connectionStage([line("guac_ready")])).toBe("opening");
    expect(connectionStage([line("docker_connecting")])).toBe("connecting");
    expect(connectionStage([line("validation")])).toBe("opening");
    expect(connectionStage([line("stats_connecting")])).toBe("connecting");
  });

  it("skips stages it does not know", () => {
    expect(connectionStage([line("auth"), line("error", "error")])).toBe(
      "signingIn",
    );
    expect(connectionStage([line("error")])).toBeNull();
    expect(connectionStage([])).toBeNull();
    expect(connectionStage(undefined)).toBeNull();
  });
});

describe("connectionReason", () => {
  it("drops the prefixes each tool adds", () => {
    expect(
      connectionReason("Failed to connect to SSH: connect ECONNREFUSED"),
    ).toBe("Connect ECONNREFUSED");
    expect(connectionReason("SSH connection failed: Timed out")).toBe(
      "Timed out",
    );
    expect(connectionReason("Connection error: Error: socket hang up")).toBe(
      "Socket hang up",
    );
    expect(connectionReason("Connection failed: refused")).toBe("Refused");
  });

  it("keeps other text and handles empty input", () => {
    expect(
      connectionReason("All configured authentication methods failed"),
    ).toBe("All configured authentication methods failed");
    expect(connectionReason("  ")).toBe("");
    expect(connectionReason(null)).toBe("");
    expect(connectionReason(undefined)).toBe("");
  });
});

describe("connectionReasonCode", () => {
  it("names the common failures every tool hits", () => {
    expect(
      connectionReasonCode(["SSH error: Connection refused. Check the port"]),
    ).toBe("refused");
    expect(connectionReasonCode(["connect ECONNREFUSED 10.0.0.5:22"])).toBe(
      "refused",
    );
    expect(
      connectionReasonCode(["All configured authentication methods failed"]),
    ).toBe("auth");
    expect(
      connectionReasonCode(["Connection error", "The password has expired"]),
    ).toBe("passwordExpired");
    expect(connectionReasonCode(["The account is locked or turned off"])).toBe(
      "accountBlocked",
    );
    for (const [said, code] of [
      ["The server could not start the program", "program"],
      ["The server ended the session", "ended"],
    ]) {
      expect(connectionReasonCode([said])).toBe(code);
      expect(waitsForPerson({ message: said })).toBe(true);
    }
    expect(connectionReasonCode(["getaddrinfo ENOTFOUND web-1"])).toBe(
      "notFound",
    );
    expect(connectionReasonCode(["connect EHOSTUNREACH"])).toBe("unreachable");
    expect(
      connectionReasonCode(["Timed out while waiting for handshake"]),
    ).toBe("timeout");
    expect(connectionReasonCode(["read ECONNRESET"])).toBe("reset");
    expect(
      connectionReasonCode(["Handshake failed: no matching cipher found"]),
    ).toBe("algorithms");
    // Turning on old algorithms does not help a server with only a new one.
    expect(
      connectionReasonCode([
        "Handshake failed: no matching host key format. Termix supports none of the server's host key types",
      ]),
    ).toBe("hostKeyType");
  });

  it("does not try again on a shared host the user has no login for", () => {
    expect(
      waitsForPerson({
        message: `Could not connect to SSH: ${HOST_LOGIN_REQUIRED_MESSAGE}`,
      }),
    ).toBe(true);
  });

  it("reads the texts in order and skips empty ones", () => {
    expect(
      connectionReasonCode([null, "", "Connection failed", "read ECONNRESET"]),
    ).toBe("reset");
    expect(connectionReasonCode(["Connection failed"])).toBeNull();
    expect(connectionReasonCode([])).toBeNull();
  });
});

describe("connectionTarget", () => {
  it("writes user@host:port with what it has", () => {
    expect(
      connectionTarget({ ip: "10.0.0.5", username: "root", port: 22 }),
    ).toBe("root@10.0.0.5:22");
    expect(connectionTarget({ ip: "10.0.0.5" })).toBe("10.0.0.5");
    expect(connectionTarget({ ip: "", username: "root" })).toBeUndefined();
  });
});

describe("editHostAction", () => {
  it("opens the editor of a saved host", () => {
    const editHost = vi.fn();
    editHostAction({ editHost }, { id: "12" })?.();
    editHostAction({ editHost }, { id: 7 })?.();
    expect(editHost.mock.calls).toEqual([[12], [7]]);
  });

  it("gives nothing for quick connect hosts or a shell without the editor", () => {
    const editHost = vi.fn();
    expect(
      editHostAction({ editHost }, { id: "quick-connect-1" }),
    ).toBeUndefined();
    expect(editHostAction({ editHost }, { id: 0 })).toBeUndefined();
    expect(editHostAction({ editHost }, undefined)).toBeUndefined();
    expect(editHostAction({}, { id: 3 })).toBeUndefined();
    expect(editHostAction(null, { id: 3 })).toBeUndefined();
    expect(
      editHostAction({ editHost }, { id: "99999999999999999999" }),
    ).toBeUndefined();
  });

  it.each([
    ["connect", false],
    ["view", false],
    ["edit", true],
    ["manage", true],
  ] as const)("knows what a %s share allows", (permissionLevel, allowed) => {
    const host = { id: 3, isShared: true, permissionLevel };
    expect(!!editHostAction({ editHost: vi.fn() }, host)).toBe(allowed);
  });
});
