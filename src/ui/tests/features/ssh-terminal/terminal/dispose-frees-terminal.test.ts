import { expect, it, vi } from "vitest";
import type { FitAddon } from "@xterm/addon-fit";
import { fixture } from "./session-fixture";

// Plugin frames can hold the handle after the tab is gone, so a closed
// session must not lead to xterm and its scrollback.
it("drops every path to xterm when the tab closes", () => {
  const { session } = fixture({ id: 1 });
  const internals = session as unknown as { rendererDispose: unknown };
  const renderers = vi.fn();
  internals.rendererDispose = renderers;
  session.fitAddon = {} as FitAddon;
  session.element = document.createElement("div");
  const stop = session.handle.subscribeOutput(() => {});
  session.sessionListeners.add(() => {});

  session.dispose();

  expect(renderers).toHaveBeenCalledOnce();
  expect(session.term).toBeNull();
  expect(session.fitAddon).toBeNull();
  expect(session.element).toBeNull();
  expect(internals.rendererDispose).toBeNull();
  expect(session.outputListeners.size).toBe(0);
  expect(session.sessionListeners.size).toBe(0);
  stop();
});
