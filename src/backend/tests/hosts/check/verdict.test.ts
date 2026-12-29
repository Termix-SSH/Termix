import { describe, expect, it } from "vitest";
import { verdictOf } from "../../../hosts/check/verdict.js";
import type {
  CheckResult,
  NameResult,
  PingResult,
  PortResult,
} from "../../../../types/host-check.js";

const name = (over: Partial<NameResult> = {}): NameResult => ({
  kind: "name",
  target: "host",
  state: "found",
  name: "web",
  addresses: ["10.0.0.1"],
  ...over,
});
const port = (over: Partial<PortResult> = {}): PortResult => ({
  kind: "port",
  target: "host",
  protocol: "ssh",
  port: 22,
  through: false,
  state: "open",
  tries: [1, 1, 1],
  answer: { protocol: "ssh", web: false, banner: "SSH-2.0-x", silent: false },
  ...over,
});
const shut = (state: PortResult["state"], over: Partial<PortResult> = {}) =>
  port({ state, tries: [null, null, null], answer: null, ...over });
const ping = (state: PingResult["state"]): PingResult => ({
  kind: "ping",
  target: "host",
  state,
  ms: null,
});
const said = (over: Partial<NonNullable<PortResult["answer"]>>) => ({
  protocol: null,
  web: false,
  banner: null,
  silent: false,
  ...over,
});

const code = (
  results: CheckResult[],
  { knock = false, waiting = false } = {},
) => verdictOf(results, { knock, waiting }).code;

describe("the likely cause", () => {
  it.each<[string, CheckResult[], string]>([
    ["all fine", [name(), port(), ping("reply")], "fine"],
    ["no ping alone", [name(), port(), ping("none")], "fine"],
    ["unknown name", [name({ state: "unknown" })], "nameUnknown"],
    ["name server is silent", [name({ state: "noAnswer" })], "nameServer"],
    ["only the other family", [name({ state: "wrongFamily" })], "nameFamily"],
    ["refused", [name(), shut("refused"), ping("none")], "refused"],
    [
      "silent port, ping",
      [name(), shut("noAnswer"), ping("reply")],
      "filtered",
    ],
    [
      "silent port, another answers",
      [name(), shut("noAnswer"), shut("refused", { protocol: "rdp" })],
      "filtered",
    ],
    ["nothing at all", [name(), shut("noAnswer"), ping("none")], "off"],
    ["no way there", [name(), shut("unreachable")], "unreachable"],
    ["one try failed", [name(), port({ tries: [1, null, 1] })], "flaky"],
    [
      "web server on the SSH port",
      [name(), port({ answer: said({ web: true }) })],
      "wrongService",
    ],
    [
      "open and silent",
      [name(), port({ answer: said({ silent: true }) })],
      "silent",
    ],
    [
      "silent telnet",
      [name(), port({ protocol: "telnet", answer: said({ silent: true }) })],
      "fine",
    ],
    [
      "screen sharing speaks VNC",
      [name(), port({ protocol: "ard", answer: said({ protocol: "vnc" }) })],
      "fine",
    ],
    [
      "jump host does not forward",
      [shut("forwardingRefused", { through: true })],
      "jumpForwarding",
    ],
  ])("%s", (_what, results, expected) => {
    expect(code(results)).toBe(expected);
  });

  it("names what answered on the port", () => {
    expect(
      verdictOf([port({ answer: said({ web: true }) })], {
        knock: false,
        waiting: false,
      }),
    ).toEqual({
      code: "wrongService",
      target: "host",
      port: 22,
      protocol: "ssh",
      found: "web",
    });
  });

  it("calls a closed SSH port normal before the knock", () => {
    const results = [name(), shut("noAnswer"), ping("none")];
    expect(code(results, { knock: true })).toBe("knock");
  });

  it("puts the first stop's trouble before the host's", () => {
    const jump = shut("refused", { target: "jump" });
    expect(
      verdictOf([shut("noAnswer"), jump], { knock: false, waiting: true }),
    ).toMatchObject({ code: "refused", target: "jump" });
  });

  it("passes over a shaky jump host for a port that never opened", () => {
    const jump = port({ target: "jump", tries: [1, null, 1] });
    expect(code([jump, shut("refused")])).toBe("refused");
    expect(code([jump, port()])).toBe("flaky");
  });

  it("says when only the first stop was looked at", () => {
    const answered = { answer: null, protocol: "proxy" as const };
    const proxy = port({ target: "proxy", ...answered });
    expect(code([proxy])).toBe("proxyFine");
    expect(code([port({ target: "jump" })], { waiting: true })).toBe(
      "jumpFine",
    );
  });
});
