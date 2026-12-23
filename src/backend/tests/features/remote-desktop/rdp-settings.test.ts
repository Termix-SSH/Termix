import { describe, expect, it } from "vitest";
import {
  buildRdpSettings,
  rdpGraphics,
  resolveRdpDomain,
} from "../../../features/remote-desktop/rdp-settings.js";

describe("buildRdpSettings", () => {
  it("keeps saved RDP settings authoritative over stale advanced config", () => {
    expect(
      buildRdpSettings({
        port: 3390,
        domain: "EXAMPLE",
        security: "nla",
        ignoreCert: true,
        guacConfig: {
          port: 3389,
          domain: "OLD",
          security: "rdp",
          "ignore-cert": false,
          "color-depth": 24,
        },
        guacdOverrides: { guacdHost: "guacd.internal" },
      }),
    ).toEqual({
      port: 3390,
      domain: "EXAMPLE",
      security: "nla",
      "ignore-cert": true,
      "color-depth": 24,
      guacdHost: "guacd.internal",
    });
  });

  it("preserves an advanced security value when no saved value exists", () => {
    expect(
      buildRdpSettings({
        port: 3389,
        ignoreCert: false,
        guacConfig: { security: "tls" },
        guacdOverrides: {},
      }).security,
    ).toBe("tls");
  });

  it("uses the prompted domain for prompt-on-connect authentication", () => {
    expect(resolveRdpDomain("none", "EXAMPLE", "OLD")).toBe("EXAMPLE");
    expect(resolveRdpDomain("none", "", "OLD")).toBe("");
  });

  it("keeps the stored domain for saved authentication", () => {
    expect(resolveRdpDomain("direct", "EXAMPLE", "SAVED")).toBe("SAVED");
    expect(resolveRdpDomain("none", undefined, "SAVED")).toBe("SAVED");
  });
});

describe("rdpGraphics", () => {
  it.each([
    [{ h264: true }, {}, { "termix-h264": "auto" }],
    [{ h264: true }, { graphics: "auto" }, { "termix-h264": "auto" }],
    [{ h264: true }, { graphics: "h264" }, { "termix-h264": "always" }],
    [{ h264: true }, { graphics: "compatible" }, {}],
    // The phone app and old browsers don't say they can.
    [{}, { graphics: "h264" }, {}],
    [{ h264: "true" }, { graphics: "h264" }, {}],
  ])("%j with %j gives %j", (body, config, wanted) => {
    expect(rdpGraphics(body, config)).toEqual(wanted);
  });
});
