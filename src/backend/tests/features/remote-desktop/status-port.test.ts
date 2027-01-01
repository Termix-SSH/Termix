import { describe, expect, it } from "vitest";
import { statusPort } from "../../../features/remote-desktop/status-port.js";

type Settings = Parameters<typeof statusPort>[1];

const settings = (over: Partial<Settings> = {}) =>
  ({
    rdpPort: 3390,
    vncPort: 5901,
    telnetPort: 23,
    rustdeskPort: 21118,
    rustdeskDirect: false,
    guacamoleConfig: {},
    ...over,
  }) as Settings;

describe("statusPort", () => {
  it("pings a remote desktop on its own port", () => {
    expect(statusPort("rdp", settings())).toBe(3390);
    expect(statusPort("telnet", settings())).toBe(23);
  });

  it("does not ping a computer behind an RD Gateway", () => {
    const guacamoleConfig = { "gateway-hostname": "gw.example.com" };
    expect(statusPort("rdp", settings({ guacamoleConfig }))).toBeNull();
    expect(statusPort("telnet", settings({ guacamoleConfig }))).toBe(23);
  });

  it("does not ping VNC or a device reached by its RustDesk ID", () => {
    expect(statusPort("vnc", settings())).toBeNull();
    expect(statusPort("rustdesk", settings())).toBeNull();
    expect(statusPort("rustdesk", settings({ rustdeskDirect: true }))).toBe(
      21118,
    );
  });
});
