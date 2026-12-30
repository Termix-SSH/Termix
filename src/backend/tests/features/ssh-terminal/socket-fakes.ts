import { EventEmitter } from "node:events";
import { vi } from "vitest";
import { TerminalSessionManager } from "../../../features/ssh-terminal/session-manager.js";

/** What a shell needs so a session can own it. */
export class FakeShell extends EventEmitter {
  written: string[] = [];
  windows: string[] = [];

  write(data: string | Buffer) {
    this.written.push(data.toString());
    return true;
  }

  setWindow(rows: number, cols: number) {
    this.windows.push(`${cols}x${rows}`);
  }

  end() {}
}

/** The real session list, recording nothing. */
export function realSessions(): TerminalSessionManager {
  const log = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    success: vi.fn(),
  };
  return new TerminalSessionManager({
    log: log as never,
    getTimeoutMinutes: () => 30,
    record: () => null,
  } as never);
}

/** Stands in for ssh2's Client: records connect() and lets a test drive events. */
export class FakeSshClient extends EventEmitter {
  connectConfig: Record<string, unknown> | null = null;
  noDelayCalls: boolean[] = [];
  shells: FakeShell[] = [];
  /** How often the connection was closed from our side. */
  closed = 0;
  static instances: FakeSshClient[] = [];

  constructor() {
    super();
    FakeSshClient.instances.push(this);
  }

  connect(config: Record<string, unknown>) {
    this.connectConfig = config;
    return this;
  }

  setNoDelay(noDelay: boolean) {
    this.noDelayCalls.push(noDelay);
    return this;
  }

  /** Like ssh2: (window, cb) or (window, options, cb). */
  shell(...args: unknown[]) {
    const callback = args[args.length - 1] as (
      error: undefined,
      stream: EventEmitter,
    ) => void;
    const shell = new FakeShell();
    this.shells.push(shell);
    callback(undefined, shell);
  }

  end() {
    this.closed++;
  }

  destroy() {
    this.closed++;
  }
}

/** A ws socket that records what the server sends and lets a test send back. */
export class FakeSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  closedWith: number | null = null;

  send(message: string) {
    this.sent.push(message);
  }

  close(code = 1000) {
    this.closedWith = code;
    this.readyState = 3;
    this.emit("close");
  }

  ping() {}

  terminate() {
    this.close(1006);
  }

  message(type: string, data?: unknown) {
    this.emit("message", Buffer.from(JSON.stringify({ type, data })));
  }

  messages(): Array<Record<string, unknown>> {
    return this.sent.map((m) => JSON.parse(m));
  }
}
