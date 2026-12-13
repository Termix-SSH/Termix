import { describe, expect, it } from "vitest";
import { readPanelSettings } from "../../../../features/ssh-terminal/terminal/panel-settings";

const hostWith = (values: Record<string, unknown>) => ({
  pluginSettings: { "ssh-terminal": values },
});

describe("readPanelSettings", () => {
  it("reads saved values", () => {
    expect(
      readPanelSettings(
        hostWith({
          enableTerminalPanels: false,
          terminalPanelSide: "bottom",
          terminalPanelButtons: { order: ["b", "a"], hidden: ["c"] },
        }),
      ),
    ).toEqual({
      enabled: false,
      side: "bottom",
      buttons: { order: ["b", "a"], hidden: ["c"] },
    });
  });

  it("ignores an unknown side", () => {
    expect(readPanelSettings(hostWith({ terminalPanelSide: "up" })).side).toBe(
      "right",
    );
  });
});
