import { describe, expect, it } from "vitest";
import { readSnippetSettings } from "@/features/snippets/settings";

describe("readSnippetSettings", () => {
  it("falls back to the manifest defaults", () => {
    expect(readSnippetSettings({})).toEqual({
      foldersCollapsed: true,
      showCommands: true,
      confirmExecution: false,
      fillSudoPassword: false,
    });
  });

  it("reads saved values", () => {
    expect(
      readSnippetSettings({
        foldersCollapsed: false,
        showCommands: false,
        confirmExecution: true,
        fillSudoPassword: true,
      }),
    ).toEqual({
      foldersCollapsed: false,
      showCommands: false,
      confirmExecution: true,
      fillSudoPassword: true,
    });
  });
});
