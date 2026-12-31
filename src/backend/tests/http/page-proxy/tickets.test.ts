import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  endHostConnections,
  endUserConnections,
  resetOpenConnections,
} from "../../../hosts/open-connections.js";
import {
  createPageTickets,
  type PageTarget,
} from "../../../http/page-proxy/tickets.js";

const MINUTE = 60_000;
const PC = { hostId: 1 };
const OTHER_PC = { hostId: 2 };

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
  createPageTickets<PageTarget>({ now: () => at, bind: bind as never });

let tickets: ReturnType<typeof make>;

beforeEach(() => {
  at = 1_000_000;
  vi.clearAllMocks();
  resetOpenConnections();
  tickets = make();
});
afterEach(() => tickets.endAll());

const owner = { userId: "u1", sessionId: "s1" };

describe("page tickets", () => {
  it("names the person and target it was made for", () => {
    const a = tickets.issue(owner, PC);
    const b = tickets.issue({ userId: "u2" }, OTHER_PC);
    expect(a.id).toMatch(/^[\w-]{32}$/);
    expect(a.id).not.toBe(b.id);
    expect(tickets.use(a.id)).toMatchObject({ userId: "u1", target: PC });
    expect(tickets.use(b.id)).toMatchObject({ userId: "u2", target: OTHER_PC });
    expect(tickets.use("guess")).toBeNull();
    expect(tickets.use("")).toBeNull();
  });

  it("has to be opened within a minute", () => {
    const ticket = tickets.issue(owner, PC);
    at += MINUTE;
    expect(tickets.use(ticket.id)).toBeNull();
    at -= MINUTE;
    expect(tickets.use(ticket.id)).toBeNull();
  });

  it("stays good while it is used and ends when it is not", () => {
    const ticket = tickets.issue(owner, PC);
    for (let i = 0; i < 5; i++) {
      expect(tickets.use(ticket.id)).not.toBeNull();
      at += 14 * MINUTE;
    }
    at += MINUTE;
    expect(tickets.use(ticket.id)).toBeNull();
    expect(login.unbind).toHaveBeenCalledOnce();
  });

  it("stays good while a socket is open, up to the longest time", () => {
    const ticket = tickets.issue(owner, PC);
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
    const ticket = tickets.issue(owner, PC);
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
    const ticket = tickets.issue(owner, PC);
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

  it.each([
    ["a share ends", () => endUserConnections(PC.hostId, "u1")],
    ["the host is deleted", () => endHostConnections(PC.hostId)],
  ])("closes its sockets when %s", (_name, end) => {
    const close = vi.fn();
    const hold = tickets.hold(tickets.issue(owner, PC).id, close);
    endUserConnections(PC.hostId, "u2");
    endHostConnections(OTHER_PC.hostId);
    expect(close).not.toHaveBeenCalled();
    end();
    expect(close).toHaveBeenCalledOnce();
    hold?.release();
    expect(endHostConnections(PC.hostId)).toBe(0);
  });

  it("gives an API key, which has no login, an hour at most", () => {
    const ticket = tickets.issue({ userId: "u1" }, PC);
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
      const ticket = own.issue({ userId: "u1" }, PC);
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

  it("gives a reload the ticket this same login has for the same target", () => {
    const ticket = tickets.issue(owner, PC);
    const same = (target: PageTarget) => target === PC;
    expect(tickets.find(owner, same)?.id).toBe(ticket.id);
    expect(tickets.find(owner, (target) => target === OTHER_PC)).toBeNull();
    expect(tickets.find({ userId: "u1", sessionId: "s2" }, same)).toBeNull();
    expect(tickets.find({ userId: "u2", sessionId: "s1" }, same)).toBeNull();
    at += 16 * MINUTE;
    expect(tickets.find(owner, same)).toBeNull();
  });

  it("never shares a ticket made with an API key", () => {
    const key = { userId: "u1" };
    tickets.issue(key, PC);
    expect(tickets.find(key, () => true)).toBeNull();
  });
});
