import { describe, expect, it } from "vitest";
import { createHostShell } from "../../../../features/host-metrics/upkeep/host-shell.js";

function shellThatFailsWith(error: Error) {
  return createHostShell({
    withConnection: async () => {
      throw error;
    },
    dropPooled: () => {},
  });
}

describe("updates on a host with no saved password", () => {
  const host = { id: 1 } as never;

  it("says the login needs a password", async () => {
    const shell = shellThatFailsWith(
      Object.assign(new Error("This host needs a password and none is saved"), {
        code: "missing-secret",
      }),
    );

    await expect(shell.platform(host)).rejects.toMatchObject({
      problem: "failed",
      said: "This host needs a password and none is saved",
    });
  });

  it("leaves other connect errors as they are", async () => {
    const error = new Error("connect ECONNREFUSED");
    const shell = shellThatFailsWith(error);

    await expect(shell.platform(host)).rejects.toBe(error);
  });
});
