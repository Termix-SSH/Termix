import { describe, expect, it } from "vitest";
import { checkFrameApp } from "../../../../backend/plugins/sdk/testing";
import * as plugin from "@/features/host-status/index";
import { manifest } from "../../../../backend/features/host-status/manifest";

describe("sandboxed frame", () => {
  it("runs in a frame and only adds the history card", async () => {
    const { problems, registrations } = await checkFrameApp(plugin, {
      manifest: manifest as unknown as Record<string, unknown>,
    });
    expect(problems).toEqual([]);
    expect(
      registrations.map((entry) => (entry.data as { slotId: string }).slotId),
    ).toEqual(["host-page.tiles", "host-metrics.managers"]);
  });
});
