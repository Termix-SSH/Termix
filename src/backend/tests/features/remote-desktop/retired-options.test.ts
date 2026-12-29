import { describe, expect, it } from "vitest";
import {
  currentSecurity,
  withoutRetired,
} from "../../../features/remote-desktop/retired-options";

describe("options the host form no longer has", () => {
  it("leaves out what nothing uses, and keeps the rest", () => {
    const saved = {
      "enable-touch": true,
      "enable-gfx": false,
      "font-name": "monospace",
      "guacd-hostname": "guacd.lan",
      "guacd-port": "4823",
      "disable-audio": true,
      "server-audio": true,
      microphone: true,
      "server-layout": "de-de-qwertz",
    };
    expect(withoutRetired(saved, "rdp")).toEqual({
      "disable-audio": true,
      "server-audio": true,
      microphone: true,
      "server-layout": "de-de-qwertz",
    });
    // The same host's VNC has no sound and no keyboard layout.
    expect(withoutRetired(saved, "vnc")).toEqual({});
    expect(withoutRetired(saved, "ard")).toEqual({});
  });

  it("maps the old security choices", () => {
    expect(currentSecurity("rdp")).toBe("any");
    expect(currentSecurity("nla-ext")).toBe("nla");
    expect(currentSecurity("tls")).toBe("tls");
    expect(currentSecurity("")).toBe("");
  });
});
