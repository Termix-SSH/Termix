import { describe, expect, it } from "vitest";
import { withRecordingSettings } from "../../../features/remote-desktop/recording-settings.js";

const PATH = "/app/data/session_recordings/guacamole";
const NAME = "b7e6c0f2-0000-4000-8000-000000000000.guac";

describe("withRecordingSettings", () => {
  const policy = { required: false, typedKeys: false };

  it("takes ownership of the location and filename", () => {
    const original = {
      "recording-path": "/var/lib/termix/recordings",
      "recording-name": "${GUAC_USERNAME}-${GUAC_DATE}",
      "create-recording-path": false,
      width: "1920",
    };
    expect(withRecordingSettings(original, PATH, NAME, policy)).toEqual({
      "recording-path": PATH,
      "recording-name": NAME,
      "create-recording-path": true,
      "recording-include-keys": false,
      width: "1920",
    });
    expect(original["recording-path"]).toBe("/var/lib/termix/recordings");
  });

  it("keeps typed keys only when they were chosen", () => {
    expect(
      withRecordingSettings({}, PATH, NAME, { ...policy, typedKeys: true }),
    ).toMatchObject({ "recording-include-keys": true });
  });

  it("keeps what a host leaves out, unless recording is required", () => {
    const host = {
      "recording-exclude-output": true,
      "recording-exclude-mouse": true,
    };
    expect(withRecordingSettings(host, PATH, NAME, policy)).toMatchObject(host);
    expect(
      withRecordingSettings(host, PATH, NAME, { ...policy, required: true }),
    ).toMatchObject({
      "recording-exclude-output": false,
      "recording-exclude-mouse": false,
      "recording-include-keys": false,
    });
  });
});
