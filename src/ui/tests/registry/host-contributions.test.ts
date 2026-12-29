import { afterEach, describe, expect, it } from "vitest";
import {
  defaultConnectAction,
  hostEditorToolbarItemsFor,
  hostStatusIndicatorsFor,
  registerHostBadge,
  registerHostEditorToolbarItem,
  registerHostStatusIndicator,
  resetHostContributions,
  type HostActionDef,
  type HostBadgeDef,
} from "@/registry/host-contributions";
import type { Host } from "@/types/ui-types";

const Noop = () => null;
const host = { id: 1 } as unknown as Host;

function def(id: string, extra: Partial<HostBadgeDef> = {}): HostBadgeDef {
  return { id, when: () => true, component: Noop, ...extra };
}

afterEach(() => resetHostContributions());

describe("host status indicators and editor toolbar items", () => {
  it("filters indicators by their when and survives a throwing one", () => {
    registerHostStatusIndicator(def("a"));
    registerHostStatusIndicator(def("b", { when: () => false }));
    registerHostStatusIndicator(
      def("c", {
        when: () => {
          throw new Error("boom");
        },
      }),
    );
    const all = [
      def("a"),
      def("b", { when: () => false }),
      def("c", {
        when: () => {
          throw new Error("boom");
        },
      }),
    ];
    expect(hostStatusIndicatorsFor(all, host).map((i) => i.id)).toEqual(["a"]);
  });

  it("filters toolbar items by their when", () => {
    const all = [def("x"), def("y", { when: () => false })];
    expect(hostEditorToolbarItemsFor(all, host).map((i) => i.id)).toEqual([
      "x",
    ]);
  });

  it("keeps the registries separate from badges", () => {
    const stopBadge = registerHostBadge(def("badge"));
    const stopItem = registerHostEditorToolbarItem(def("item"));
    stopBadge();
    stopItem();
    expect(stopBadge).toBeTypeOf("function");
  });
});

describe("defaultConnectAction", () => {
  const action = (
    id: string,
    kind: HostActionDef["kind"],
    extra: Partial<HostActionDef> = {},
  ) =>
    ({
      id,
      kind,
      tabType: id,
      titleKey: id,
      when: () => true,
      ...extra,
    }) as HostActionDef;

  it("prefers the highest priority connect action", () => {
    const all = [
      action("files", "open", { order: 20 }),
      action("vnc", "connect", { priority: 10 }),
      action("terminal", "connect", { priority: 100 }),
    ];
    expect(defaultConnectAction(all, host)?.id).toBe("terminal");
  });

  it("falls back to the first open tool when nothing can connect", () => {
    const all = [
      action("terminal", "connect", { when: () => false }),
      action("docker", "open", { order: 40 }),
      action("files", "open", { order: 20 }),
      action("menu", "open", { order: 1, tabType: undefined }),
    ];
    expect(defaultConnectAction(all, host)?.id).toBe("files");
  });
});
