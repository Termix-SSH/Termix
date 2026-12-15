import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

it("honors the presenter size and sends no viewer resizes", () => {
  vi.useFakeTimers();
  const { session, term, message, socket } = fixture({ joinShareId: "share" });
  const fit = vi.fn();
  session.fitAddon = { fit } as unknown as typeof session.fitAddon;
  message("resized", { cols: 132, rows: 40 });
  session.fitTerminal();
  session.scheduleNotify(80, 24);
  vi.advanceTimersByTime(200);
  expect([term.cols, term.rows]).toEqual([132, 40]);
  expect(fit).not.toHaveBeenCalled();
  expect(socket.send).not.toHaveBeenCalled();
  for (const cols of [0, -1, 1.5, "132"])
    message("resized", { cols, rows: 24 });
  expect([term.cols, term.rows]).toEqual([132, 40]);
  message("resized", { cols: 100, rows: 30 });
  expect([term.cols, term.rows]).toEqual([100, 30]);
});
it("fits the owner locally", () => {
  const { session, message, term } = fixture();
  const fit = vi.fn();
  session.fitAddon = { fit } as unknown as typeof session.fitAddon;
  message("resized", { cols: 132, rows: 40 });
  session.fitTerminal();
  expect(term.cols).toBe(80);
  expect(fit).toHaveBeenCalledOnce();
});
