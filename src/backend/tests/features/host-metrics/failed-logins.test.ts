import { describe, expect, it } from "vitest";
import {
  countFailedLogins,
  failedLoginScript,
} from "../../../features/host-metrics/failed-logins.js";

const NOW = Date.parse("2027-01-13T12:00:00Z") / 1000;
const out = (source: string, ...lines: string[]) =>
  [`NOW ${NOW}`, "ZONE +0000", `SOURCE ${source}`, ...lines].join("\n");

const failed = (at: string) =>
  `${at} web sshd[42]: Failed password for root from 203.0.113.9 port 5 ssh2`;

describe("countFailedLogins", () => {
  it("counts the lines inside the window", () => {
    const output = out(
      "file",
      failed("2027-01-13T11:55:00+00:00"),
      failed("2027-01-13T11:59:00+00:00"),
      failed("2027-01-13T11:00:00+00:00"),
      "2027-01-13T11:59:00+00:00 web sshd[42]: Accepted password for root",
    );
    expect(countFailedLogins(output, 10)).toEqual({
      readable: true,
      count: 2,
    });
  });

  it("reads syslog dates and repeated messages", () => {
    const output = out(
      "file",
      "Jan 13 11:58:00 web sshd[1]: message repeated 4 times: [ Failed password for root from 203.0.113.9 port 5 ssh2]",
      failed("Jan 13 11:59:30"),
    );
    expect(countFailedLogins(output, 10).count).toBe(5);
  });

  it("reads lastb", () => {
    const output = out(
      "lastb",
      "root ssh:notty 203.0.113.9 2027-01-13T11:59:00+0000 - 2027-01-13T11:59:00+0000 (00:00)",
      "",
      "btmp begins 2027-01-13T00:00:00+0000",
    );
    expect(countFailedLogins(output, 10).count).toBe(1);
  });

  it("says when no log could be read", () => {
    expect(countFailedLogins(out("none"), 10)).toEqual({
      readable: false,
      count: 0,
    });
    expect(countFailedLogins("", 10).readable).toBe(false);
  });
});

describe("failedLoginScript", () => {
  it("asks the journal for the window and never names the password", () => {
    const script = failedLoginScript(15);
    expect(script).toContain("- 15 * 60");
    expect(script).toContain("printf");
    expect(script).toContain('"$TERMIX_PW"');
    expect(script).not.toContain("echo $TERMIX_PW");
  });
});
