import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TermixApp } from "@/app-api";

function fakeApp() {
  const registerExtension = vi.fn();
  return {
    registerExtension,
    app: { registerExtension } as unknown as TermixApp,
  };
}
const ids = (fn: ReturnType<typeof vi.fn>) =>
  fn.mock.calls.map(([, widget]) => (widget as { id: string }).id);

beforeEach(() => {
  vi.resetModules();
});

const load = () => import("@/features/homepage/widgets/load-widgets");

describe("homepage widgets", () => {
  it("adds nothing until a dashboard asks, then all of them once", async () => {
    const { loadWidgets, startWidgets } = await load();
    const { app, registerExtension } = fakeApp();
    startWidgets(app);
    expect(registerExtension).not.toHaveBeenCalled();
    await loadWidgets();
    await loadWidgets();
    expect(ids(registerExtension)).toContain("clock");
    expect(registerExtension).toHaveBeenCalledTimes(27);
  });

  it("adds them when the feature starts after the dashboard asked", async () => {
    const { loadWidgets, startWidgets } = await load();
    await loadWidgets();
    const { app, registerExtension } = fakeApp();
    startWidgets(app);
    await vi.waitFor(() => expect(registerExtension).toHaveBeenCalledTimes(27));
  });

  it("adds them again after a sign out and in", async () => {
    const { loadWidgets, startWidgets } = await load();
    const first = fakeApp();
    const stop = startWidgets(first.app);
    await loadWidgets();
    stop();
    const second = fakeApp();
    startWidgets(second.app);
    await loadWidgets();
    expect(second.registerExtension).toHaveBeenCalledTimes(27);
  });
});
