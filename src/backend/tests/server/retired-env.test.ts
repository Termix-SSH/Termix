import { afterEach, describe, expect, it, vi } from "vitest";
import { systemLogger } from "../../logging/logger.js";
import { logRetiredEnv, retiredEnvSet } from "../../server/retired-env.js";

afterEach(() => vi.restoreAllMocks());

describe("environment variables that do nothing any more", () => {
  it("names the ones that are set", () => {
    expect(
      retiredEnvSet({
        GUACD_HOST: "guacd",
        GUACD_PORT: " ",
        GUACAMOLE_ENCRYPTION_KEY: "secret",
        RDP_DRIVE_PATH: "/drive",
      }),
    ).toEqual(["GUACD_HOST", "GUACAMOLE_ENCRYPTION_KEY"]);
  });

  it("logs one line with names and no values", () => {
    const warn = vi.spyOn(systemLogger, "warn").mockReturnValue(undefined);
    logRetiredEnv({ GUACD_HOST: "my-guacd", GUACAMOLE_ENCRYPTION_KEY: "key!" });
    expect(warn).toHaveBeenCalledOnce();
    const line = JSON.stringify(warn.mock.calls[0]);
    expect(line).toContain("GUACD_HOST, GUACAMOLE_ENCRYPTION_KEY");
    expect(line).not.toMatch(/my-guacd|key!/);
  });

  it("stays quiet when there are none", () => {
    const warn = vi.spyOn(systemLogger, "warn").mockReturnValue(undefined);
    logRetiredEnv({ PORT: "8080" });
    expect(warn).not.toHaveBeenCalled();
  });
});
