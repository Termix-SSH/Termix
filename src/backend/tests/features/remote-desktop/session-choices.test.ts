import { describe, expect, it } from "vitest";
import {
  readSessionQuality,
  withSessionChoices,
} from "../../../features/remote-desktop/session-choices.js";

describe("withSessionChoices", () => {
  const base = { "color-depth": 24, "enable-wallpaper": true };

  it("keeps the host settings when nothing is picked", () => {
    expect(withSessionChoices(base, "rdp", {})).toEqual(base);
  });

  it("raises the color depth for high quality", () => {
    expect(withSessionChoices(base, "rdp", { quality: "high" })).toMatchObject({
      "color-depth": 32,
    });
    expect(withSessionChoices(base, "vnc", { quality: "high" })).toMatchObject({
      "color-depth": 24,
    });
  });

  it("drops extras for low quality on RDP", () => {
    const out = withSessionChoices(base, "rdp", { quality: "low" });
    expect(out["color-depth"]).toBe(16);
    expect(out["enable-wallpaper"]).toBe(false);
  });

  it("only lowers color depth for low quality on VNC", () => {
    expect(withSessionChoices(base, "vnc", { quality: "low" })).toEqual({
      ...base,
      "color-depth": 16,
    });
  });

  it("turns RDP sound off only when asked", () => {
    expect(withSessionChoices(base, "rdp", { sound: false })).toMatchObject({
      "disable-audio": true,
    });
    expect(withSessionChoices(base, "rdp", { sound: "false" })).toEqual(base);
  });

  it("turns off sound that would play on the server", () => {
    const server = { "disable-audio": true, "server-audio": true };
    expect(withSessionChoices(server, "rdp", { sound: false })).toEqual({
      "disable-audio": true,
    });
    expect(withSessionChoices(server, "rdp", { sound: true })).toEqual(server);
  });

  it("never changes other settings from the body", () => {
    const out = withSessionChoices(base, "rdp", {
      quality: "low",
      "guacd-hostname": "evil",
      "color-depth": 8,
    });
    expect(out).not.toHaveProperty("guacd-hostname");
    expect(out["color-depth"]).toBe(16);
  });

  it("leaves telnet alone", () => {
    expect(withSessionChoices(base, "telnet", { quality: "low" })).toBe(base);
  });

  it("reads unknown quality as auto", () => {
    expect(readSessionQuality("ultra")).toBe("auto");
    expect(readSessionQuality("low")).toBe("low");
  });
});
