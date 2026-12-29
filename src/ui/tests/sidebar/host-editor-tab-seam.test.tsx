import { afterEach, describe, expect, it } from "vitest";
import { Puzzle } from "lucide-react";
import {
  getHostEditorSection,
  hostEditorSectionList,
  makeHostTabs,
  registerHostEditorSection,
  resetHostEditorSections,
} from "@/registry/host-editor-sections";

const FAKE_TAB_ID = "__test_plugin_host_editor_tab__";

function FakeTabComponent() {
  return null;
}

afterEach(() => resetHostEditorSections());

describe("host editor sections", () => {
  it("is not registered by default", () => {
    expect(getHostEditorSection(FAKE_TAB_ID)).toBeUndefined();
    expect(hostEditorSectionList()).toEqual([]);
  });

  it("registers and disposes a section", () => {
    const dispose = registerHostEditorSection({
      id: FAKE_TAB_ID,
      group: "ssh",
      labelKey: "nav.fakePluginItem",
      icon: Puzzle,
      component: FakeTabComponent,
    });
    expect(getHostEditorSection(FAKE_TAB_ID)?.component).toBe(FakeTabComponent);
    dispose();
    expect(getHostEditorSection(FAKE_TAB_ID)).toBeUndefined();
  });
  it("treats a section whose visible throws as hidden", () => {
    registerHostEditorSection({
      id: FAKE_TAB_ID,
      group: "top",
      labelKey: "nav.fakePluginItem",
      visible: () => {
        throw new Error("broken plugin");
      },
      component: FakeTabComponent,
    });
    expect(makeHostTabs((key) => key, {}).map((tab) => tab.id)).not.toContain(
      FAKE_TAB_ID,
    );
  });
});
