import { describe, expect, it } from "vitest";
import { coreGroupOf, editorGroups } from "@/hosts/editor/section-groups";
import type { HostEditorSectionDef } from "@/registry/host-editor-sections";

function section(
  id: string,
  extra: Partial<HostEditorSectionDef> = {},
): HostEditorSectionDef {
  return {
    id,
    group: "top",
    labelKey: `${id}.label`,
    component: () => null,
    ...extra,
  };
}

const ids = (groups: { id: string }[]) => groups.map((group) => group.id);

describe("coreGroupOf", () => {
  it("places sections by their own id, their feature id or plugin id", () => {
    expect(coreGroupOf(section("rdp"))).toBe("remote");
    expect(coreGroupOf(section("feature:docker"))).toBe("docker");
    expect(coreGroupOf(section("x", { pluginId: "host-metrics" }))).toBe(
      "stats",
    );
    expect(coreGroupOf(section("wol", { pluginId: "wake-on-lan" }))).toBeNull();
  });
});

describe("editorGroups", () => {
  it("shows only General and Stats for a host with no SSH and no sections", () => {
    expect(ids(editorGroups([], {}))).toEqual(["general", "stats"]);
  });

  it("adds the SSH items when SSH is on, and Sharing only when allowed", () => {
    expect(ids(editorGroups([], { enableSsh: true }))).toEqual([
      "general",
      "login",
      "terminal",
      "stats",
      "network",
    ]);
    expect(
      ids(editorGroups([], { enableSsh: true }, { canShare: true })),
    ).toContain("sharing");
  });

  it("puts known sections under their core item and gives others their own", () => {
    const groups = editorGroups(
      [
        section("rdp"),
        section("tunnels"),
        section("wol", { pluginId: "wake-on-lan", label: "Wake" }),
      ],
      { enableRdp: true },
    );
    expect(ids(groups)).toEqual([
      "general",
      "remote",
      "stats",
      "tunnels",
      "wol",
    ]);
    expect(
      groups.find((group) => group.id === "remote")?.sections,
    ).toHaveLength(1);
    expect(groups.at(-1)).toMatchObject({
      labelKey: "wol.label",
      label: "Wake",
    });
  });

  it("hides SSH group sections without SSH and sections whose check says no", () => {
    const groups = editorGroups(
      [
        section("terminal", { group: "ssh" }),
        section("smb", { visible: (p) => !!p.enableSmb }),
        section("broken", {
          visible: () => {
            throw new Error("bad");
          },
        }),
      ],
      {},
    );
    expect(ids(groups)).toEqual(["general", "stats"]);
  });

  it("in defaults mode shows only sections that offer defaults", () => {
    const groups = editorGroups(
      [
        section("terminal", { group: "ssh", defaults: true }),
        section("rdp"),
        section("extra", { defaults: "only" }),
      ],
      {},
      { defaultsMode: true, canShare: true },
    );
    expect(ids(groups)).toEqual([
      "general",
      "login",
      "terminal",
      "stats",
      "network",
      "extra",
    ]);
  });

  it("never shows defaults only sections on a host", () => {
    const groups = editorGroups([section("extra", { defaults: "only" })], {});
    expect(ids(groups)).not.toContain("extra");
  });
});
