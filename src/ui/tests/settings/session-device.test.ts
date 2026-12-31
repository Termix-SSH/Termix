import { expect, it } from "vitest";
import { sessionDevice } from "@/settings/server/session-device";

const t = (key: string) => key;

it("names a client that is not a browser in plain words", () => {
  expect(sessionDevice("Unknown Browser Unknown on Unknown OS", t)).toBe(
    "admin.sessionOtherClient",
  );
  expect(sessionDevice("Firefox 151.0 on Linux", t)).toBe(
    "Firefox 151.0 on Linux",
  );
});
