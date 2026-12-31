import { describe, expect, it, vi } from "vitest";
import { createFrameApp } from "@/plugin-frame/frame-app";

function Screen() {
  return null;
}

function frameApp(call = vi.fn(async (): Promise<unknown> => null)) {
  const register = vi.fn();
  const { app, dispose } = createFrameApp({
    pluginId: "webauthn",
    role: "background",
    manifest: {
      id: "webauthn",
      name: "WebAuthn",
      capabilities: ["auth:provide"],
      contributes: {},
    } as never,
    register,
    unregister: vi.fn(),
    call,
    api: {} as never,
    fetch: vi.fn() as never,
    wsUrl: vi.fn() as never,
  });
  return { app, dispose, register, call };
}

describe("auth parts in a frame", () => {
  it("refuses login and second factor screens, which the shell draws", () => {
    const { app, dispose } = frameApp();
    expect(() =>
      app.registerLoginMethod({
        id: "passkey",
        titleKey: "signIn",
        component: Screen,
      }),
    ).toThrow(/shell draws/);
    expect(() =>
      app.registerSecondFactorUI({
        id: "key",
        titleKey: "key",
        component: Screen,
      }),
    ).toThrow(/shell draws/);
    dispose();
  });

  it("reports only the enrolment screen", () => {
    const { app, register, dispose } = frameApp();
    app.registerLoginMethod({
      id: "passkey",
      titleKey: "signIn",
      enrollment: Screen,
    });
    app.registerSecondFactorUI({
      id: "key",
      titleKey: "key",
      enrollment: Screen,
    });
    const kinds = register.mock.calls.map((call) => call[1]);
    expect(kinds).toEqual(["loginEnrollment", "factorEnrollment"]);
    expect(register.mock.calls[0][2]).toMatchObject({
      id: "passkey",
      titleKey: "signIn",
      enrollment: expect.objectContaining({ $component: expect.any(String) }),
    });
    dispose();
  });

  it("registers nothing for a method with no enrolment", () => {
    const { app, register, dispose } = frameApp();
    app.registerLoginMethod({ id: "sso", titleKey: "signIn" });
    expect(register).not.toHaveBeenCalled();
    dispose();
  });

  it("asks the shell for security key steps by id only", async () => {
    const call = vi.fn(async () => ({ added: true }));
    const { app, dispose } = frameApp(call);
    await expect(app.auth!.webauthn("add-key", { name: "x" })).resolves.toEqual(
      { added: true },
    );
    expect(call).toHaveBeenCalledWith("passkey.run", "add-key", { name: "x" });
    dispose();
  });
});

describe("a view registered after activate", () => {
  it("is found once the plugin adds it", async () => {
    const { whenFrameComponent } = await import("@/plugin-frame/frame-app");
    const { app, dispose } = frameApp();
    const waiting = whenFrameComponent("hostSection:late", 2000, 5);
    setTimeout(() => {
      app.registerHostEditorSection({
        id: "late",
        group: "top",
        titleKey: "x",
        component: Screen,
      } as never);
    }, 30);
    expect(await waiting).toBeTypeOf("function");
    dispose();
  });

  it("gives up after the wait when it never comes", async () => {
    const { whenFrameComponent } = await import("@/plugin-frame/frame-app");
    expect(
      await whenFrameComponent("hostSection:never", 40, 5),
    ).toBeUndefined();
  });
});

describe("icons a frame sends", () => {
  /** Like pve-power's: a plain SVG component, not a lucide-react icon. */
  function HandDrawn() {
    return null;
  }

  function iconApp() {
    const register = vi.fn();
    const warn = vi.fn();
    const { app, dispose } = createFrameApp({
      pluginId: "drawn",
      role: "background",
      manifest: {
        id: "drawn",
        name: "Drawn",
        contributes: { tabs: [{ id: "drawn", titleKey: "title" }] },
      } as never,
      register,
      unregister: vi.fn(),
      call: vi.fn(async () => null),
      api: {} as never,
      fetch: vi.fn() as never,
      wsUrl: vi.fn() as never,
      warn,
    } as never);
    const sent = (kind: string) =>
      register.mock.calls.find((call) => call[1] === kind)?.[2] as
        Record<string, unknown> | undefined;
    return { app, dispose, sent, warn };
  }

  it("sends the plugin glyph for an icon that is not a lucide icon", () => {
    const { app, dispose, sent, warn } = iconApp();
    app.registerRailItem({ id: "drawn", titleKey: "title", icon: HandDrawn });
    app.registerHostAction({
      id: "drawn.open",
      titleKey: "title",
      icon: HandDrawn,
      kind: "open",
      when: () => true,
    });
    app.registerHostProtocol({
      id: "drawn",
      titleKey: "title",
      icon: HandDrawn,
    } as never);
    expect(sent("railItem")?.icon).toEqual({ $icon: "Puzzle" });
    expect(sent("hostAction")?.icon).toEqual({ $icon: "Puzzle" });
    expect(sent("hostProtocol")?.icon).toEqual({ $icon: "Puzzle" });
    expect(warn).toHaveBeenCalled();
    dispose();
  });

  it("leaves an icon out when the plugin gave none", () => {
    const { app, dispose, sent } = iconApp();
    app.registerRailItem({ id: "drawn", titleKey: "title" } as never);
    expect(sent("railItem")?.icon).toBeUndefined();
    dispose();
  });
});

describe("the desktop's linked server in a frame", () => {
  it("asks the shell, not the state read when the shell started", async () => {
    // The frame's shared state still says the desktop is not linked.
    const call = vi.fn(async () => "https://linked.example");
    const { app, dispose } = frameApp(call);
    await expect(app.desktop.remoteServerUrl()).resolves.toBe(
      "https://linked.example",
    );
    expect(call).toHaveBeenCalledWith("desktop.remoteServerUrl");
    dispose();
  });

  it("is null when the desktop is not linked", async () => {
    const { app, dispose } = frameApp(vi.fn(async () => undefined));
    await expect(app.desktop.remoteServerUrl()).resolves.toBeNull();
    dispose();
  });
});
