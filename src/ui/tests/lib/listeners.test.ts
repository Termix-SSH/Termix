import { expect, it, vi } from "vitest";
import { createListeners } from "@/lib/listeners";

it("tells everyone, also when one leaves while it is told", () => {
  const listeners = createListeners<[number]>();
  const heard = vi.fn();
  const leave = listeners.subscribe(() => leave());
  listeners.subscribe(heard);
  listeners.emit(1);
  listeners.emit(2);
  expect(heard.mock.calls).toEqual([[1], [2]]);
  expect(listeners.size()).toBe(1);
});
