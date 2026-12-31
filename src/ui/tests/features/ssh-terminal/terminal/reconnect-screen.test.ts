import { afterEach, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { onOpen } from "../../../../features/ssh-terminal/terminal/session/connection";
import { fixture } from "./session-fixture";

const flush = (term: Terminal, data = "") =>
  new Promise<void>((done) => term.write(data, done));

function lines(term: Terminal): string[] {
  const buffer = term.buffer.active;
  const all: string[] = [];
  for (let i = 0; i < buffer.length; i++)
    all.push(buffer.getLine(i)?.translateToString(true).trimEnd() ?? "");
  while (all.at(-1) === "") all.pop();
  return all;
}

afterEach(() => vi.useRealTimers());

it("keeps the screen while a live session is out of reach", async () => {
  const { session, term } = fixture();
  await flush(term, "one\r\ntwo\r\n$ ");
  session.sessionId = "live";
  session.attemptReconnection();
  session.clearTimers();
  await flush(term);
  expect(lines(term)).toEqual(["one", "two", "$"]);
});

it("shows a replay once, in place of the old screen", async () => {
  const { session, term, message } = fixture();
  const old = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\r\n");
  await flush(term, `${old}\r\n$ `);
  session.sessionId = "live";
  message("data", { data: `${old}\r\n$ missed`, replay: true });
  await flush(term);
  expect(lines(term)).toEqual([
    ...Array.from({ length: 60 }, (_, i) => `line ${i}`),
    "$ missed",
  ]);
});

it("starts a new shell under the old output when the session is gone", async () => {
  const { session, term, ws, message } = fixture();
  await flush(term, "old\r\n$ \x1b[?1049h\x1b[?2004h\x1b[Hvim");
  session.sessionId = "gone";
  session.reconnectAttempts = 2;
  message("sessionExpired");
  expect(session.keepScrollback).toBe(true);
  onOpen(session, ws, 80, 24, session.props.hostConfig);
  session.clearTimers();
  await flush(term);
  await flush(term, "new $ ");
  expect(term.buffer.active.type).toBe("normal");
  expect(term.modes.bracketedPasteMode).toBe(false);
  expect(lines(term)).toEqual(["old", "$", "new $"]);
});

it("does not keep a first connection that finds its saved session gone", () => {
  const { session, message } = fixture();
  session.sessionId = "gone";
  message("sessionExpired");
  expect(session.keepScrollback).toBe(false);
});
