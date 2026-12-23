import { describe, expect, it, vi } from "vitest";
import { credentialsChanged, hostsChanged } from "@/lib/change-events";

describe("change events", () => {
  it("tells a listener once per change until it leaves", () => {
    const listener = vi.fn();
    const leave = hostsChanged.subscribe(listener);
    hostsChanged.notify();
    expect(listener).toHaveBeenCalledTimes(1);
    credentialsChanged.notify();
    expect(listener).toHaveBeenCalledTimes(1);
    leave();
    hostsChanged.notify();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it.each(["termix:hosts-changed", "hosts:refresh", "ssh-hosts:changed"])(
    "hears %s from a plugin",
    (name) => {
      const listener = vi.fn();
      const leave = hostsChanged.subscribe(listener);
      window.dispatchEvent(new Event(name));
      leave();
      expect(listener).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps the names plugins listen for", () => {
    const heard = vi.fn();
    window.addEventListener("termix:hosts-changed", heard);
    hostsChanged.notify();
    window.removeEventListener("termix:hosts-changed", heard);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
