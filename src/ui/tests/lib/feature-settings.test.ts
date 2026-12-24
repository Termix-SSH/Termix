import { describe, expect, it } from "vitest";
import { featureSettings, patchFeatureSettings } from "@/lib/feature-settings";

describe("feature settings on a host form", () => {
  it("reads an empty set when the host has none", () => {
    expect(featureSettings(null, "docker")).toEqual({});
    expect(featureSettings({ pluginSettings: {} }, "docker")).toEqual({});
  });

  it("changes one key and leaves the rest and other features alone", () => {
    const form = {
      pluginSettings: { docker: { on: true, tls: 1 }, tunnels: { on: false } },
    };
    expect(patchFeatureSettings("docker", { on: false })(form)).toEqual({
      pluginSettings: { docker: { on: false, tls: 1 }, tunnels: { on: false } },
    });
    expect(form.pluginSettings.docker.on).toBe(true);
  });

  it("can work from the current values", () => {
    const form = { pluginSettings: { docker: { count: 1 } } };
    const next = patchFeatureSettings("docker", (now) => ({
      count: (now.count as number) + 1,
    }))(form);
    expect(next.pluginSettings.docker).toEqual({ count: 2 });
  });
});
