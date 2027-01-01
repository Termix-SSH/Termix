import { describe, expect, it } from "vitest";
import { withPhoneEntries } from "../../plugins/routes/phone-entries.js";

const LIST = [{ id: "docker" }, { id: "credential-tools", state: "disabled" }];

describe("the plugin list the phone app reads", () => {
  it("lists what phone app 2.x looks for, active and once each", () => {
    const shown = withPhoneEntries("Termix-Mobile/Android", LIST);
    expect(shown.map(({ id }) => id)).toEqual([
      "docker",
      "operations-center",
      "credential-tools",
    ]);
    expect(shown.slice(1)).toEqual([
      expect.objectContaining({ enabled: true, state: "active" }),
      expect.objectContaining({ enabled: true, state: "active" }),
    ]);
  });

  it("leaves the list alone for everything else", () => {
    expect(withPhoneEntries("Mozilla/5.0", LIST)).toBe(LIST);
    expect(withPhoneEntries(undefined, LIST)).toBe(LIST);
  });
});
