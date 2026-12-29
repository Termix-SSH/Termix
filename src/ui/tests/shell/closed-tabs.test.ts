import { afterEach, describe, expect, it } from "vitest";
import {
  CLOSED_TAB_LIMIT,
  clearClosedTabs,
  listClosedTabs,
  rememberClosedTab,
  takeClosedTab,
} from "@/shell/closed-tabs";
import { withoutSecrets } from "@/types/tab-data";
import { registerTabType, resetTabTypes } from "@/registry/tab-registry";
import type { Host, Tab } from "@/types/ui-types";

const host = { id: "7", name: "web" } as unknown as Host;
const saved = (id: string) => id === "7";

function tab(extra: Partial<Tab> = {}): Tab {
  return {
    id: "terminal-1",
    instanceId: "i-1",
    type: "terminal",
    label: "web",
    host,
    openedAt: 1,
    ...extra,
  };
}

afterEach(() => {
  clearClosedTabs();
  resetTabTypes();
});

describe("closed tabs", () => {
  it("keeps the newest first and only the last ten", () => {
    for (let i = 0; i < CLOSED_TAB_LIMIT + 3; i++)
      rememberClosedTab(tab({ instanceId: `i-${i}` }), { savedHost: saved });
    const list = listClosedTabs();
    expect(list).toHaveLength(CLOSED_TAB_LIMIT);
    expect(list[0].instanceId).toBe(`i-${CLOSED_TAB_LIMIT + 2}`);
    expect(takeClosedTab()?.instanceId).toBe(`i-${CLOSED_TAB_LIMIT + 2}`);
    expect(listClosedTabs()).toHaveLength(CLOSED_TAB_LIMIT - 1);
  });

  it("takes one by id and answers nothing for an unknown one", () => {
    rememberClosedTab(tab({ instanceId: "a" }), { savedHost: saved });
    rememberClosedTab(tab({ instanceId: "b" }), { savedHost: saved });
    const older = listClosedTabs()[1];
    expect(takeClosedTab("nope")).toBeUndefined();
    expect(takeClosedTab(older.id)?.instanceId).toBe("a");
    expect(listClosedTabs().map((t) => t.instanceId)).toEqual(["b"]);
  });

  it("keeps the folder and group but no host object", () => {
    rememberClosedTab(tab({ group: "prod", data: { initialPath: "/x" } }), {
      savedHost: saved,
      folder: "/var/log",
    });
    expect(listClosedTabs()[0]).toMatchObject({
      hostId: "7",
      folder: "/var/log",
      group: "prod",
    });
    expect(listClosedTabs()[0]).not.toHaveProperty("host");
  });

  it("leaves out pages, splits and quick connect hosts", () => {
    registerTabType({ id: "shell", component: () => null, session: true });
    for (const skipped of [
      tab({ type: "dashboard", host: undefined }),
      tab({ type: "split-screen" }),
      tab({ type: "settings", host: undefined }),
      tab({ host: { id: "quick-1" } as unknown as Host }),
    ])
      rememberClosedTab(skipped, { savedHost: saved });
    expect(listClosedTabs()).toEqual([]);
    rememberClosedTab(tab({ type: "shell", host: undefined }), {
      savedHost: saved,
    });
    expect(listClosedTabs()).toHaveLength(1);
  });

  it("drops anything that looks like a secret from tab data", () => {
    expect(
      withoutSecrets({
        path: "/a",
        password: "x",
        nested: { apiToken: "y", key: "z", keep: 1 },
      }),
    ).toEqual({ path: "/a", nested: { keep: 1 } });
  });
});
