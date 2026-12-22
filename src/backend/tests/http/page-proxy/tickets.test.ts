import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPageTickets } from "../../../http/page-proxy/tickets.js";

const MINUTE = 60_000;

let at = 0;
const login = {
  close: null as null | (() => void),
  markActive: vi.fn(),
  unbind: vi.fn(),
};
const bind = vi.fn((binding: { close: () => void }) => {
  login.close = binding.close;
  return { markActive: login.markActive, unbind: login.unbind };
});

const make = () =>
  createPageTickets<string>({ now: () => at, bind: bind as never });

let tickets: ReturnType<typeof make>;

beforeEach(() => {
  at = 1_000_000;
  vi.clearAllMocks();
  tickets = make();
});
afterEach(() => tickets.endAll());

const owner = { userId: "u1", sessionId: "s1" };

describe("page tickets", () => {
  it("names the person and target it was made for", () => {
    const a = tickets.issue(owner, "pc-1");
    const b = tickets.issue({ userId: "u2" }, "pc-2");
    expect(a.id).toMatch(/^[\w-]{32}$/);
    expect(a.id).not.toBe(b.id);
    expect(tickets.use(a.id)).toMatchObject({ userId: "u1", target: "pc-1" });
    expect(tickets.use(b.id)).toMatchObject({ userId: "u2", target: "pc-2" });
    expect(tickets.use("guess")).toBeNull();
    expect(tickets.use("")).toBeNull();
  });

  it("has to be opened within a minute", () => {
    const ticket = tickets.issue(owner, "pc");
    at += MINUTE;
    expect(tickets.use(ticket.id)).toBeNull();
    at -= MINUTE;
    expect(tickets.use(ticket.id)).toBeNull();
  });

  it("stays good while it is used and ends when it is not", () => {
    const ticket = tickets.issue(owner, "pc");
    for (let i = 0; i < 5; i++) {
      expect(tickets.use(ticket.id)).not.toBeNull();
      at += 14 * MINUTE;
    }
    at += MINUTE;
    expect(tickets.use(ticket.id)).toBeNull();
    expect(login.unbind).toHaveBeenCalledOnce();
  });

  it("stays good while a socket is open, up to the longest time", () => {
    const ticket = tickets.issue(owner, "pc");
    const close = vi.fn();
    const hold = tickets.hold(ticket.id, close);
    at += 11 * 60 * MINUTE;
    expect(tickets.use(ticket.id)).not.toBeNull();
    hold?.active();
    expect(login.markActive).toHaveBeenCalled();
    at += 60 * MINUTE;
    expect(tickets.use(ticket.id)).toBeNull();
    expect(close).toHaveBeenCalledOnce();
  });

  it("starts the idle time over when the socket closes", () => {
    const ticket = tickets.issue(owner, "pc");
    const close = vi.fn();
    const hold = tickets.hold(ticket.id, close);
    at += 60 * MINUTE;
    hold?.release();
    at += 14 * MINUTE;
    expect(tickets.use(ticket.id)).not.toBeNull();
    tickets.end(ticket.id);
    expect(close).not.toHaveBeenCalled();
  });

  it("ends with the login that asked for it, closing its sockets", () => {
    const ticket = tickets.issue(owner, "pc");
    expect(bind).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s1", userId: "u1" }),
    );
    const close = vi.fn();
    tickets.hold(ticket.id, close);
    login.close?.();
    expect(close).toHaveBeenCalledOnce();
    expect(tickets.use(ticket.id)).toBeNull();
    expect(tickets.hold(ticket.id, close)).toBeNull();
  });

  it("gives an API key, which has no login, an hour at most", () => {
    const ticket = tickets.issue({ userId: "u1" }, "pc");
    expect(bind).not.toHaveBeenCalled();
    tickets.hold(ticket.id, () => undefined);
    at += 59 * MINUTE;
    expect(tickets.use(ticket.id)).not.toBeNull();
    at += MINUTE;
    expect(tickets.use(ticket.id)).toBeNull();
  });

  it("closes an open socket on time with nobody asking", () => {
    vi.useFakeTimers();
    try {
      const own = make();
      const ticket = own.issue({ userId: "u1" }, "pc");
      const close = vi.fn();
      own.hold(ticket.id, close);
      at += 60 * MINUTE;
      vi.advanceTimersByTime(30_000);
      expect(close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
