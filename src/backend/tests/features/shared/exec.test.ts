import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { ClientChannel } from "ssh2";
import { collectExec, type OpenExec } from "../../../features/shared/exec.js";
import {
  isSudoPasswordRejected,
  stripSudoPromptPrefix,
  stripSudoPrompts,
  sudoStdin,
  sudoStdinCommand,
} from "../../../features/shared/sudo.js";

function fakeChannel() {
  const stream = new EventEmitter() as EventEmitter & {
    stderr: EventEmitter;
    write: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };
  stream.stderr = new EventEmitter();
  stream.write = vi.fn();
  stream.close = vi.fn();
  return stream;
}

function opener(script: (stream: ReturnType<typeof fakeChannel>) => void) {
  const stream = fakeChannel();
  const commands: string[] = [];
  const open: OpenExec = (command, callback) => {
    commands.push(command);
    callback(undefined, stream as unknown as ClientChannel);
    script(stream);
  };
  return { open, stream, commands };
}

describe("collectExec", () => {
  it("keeps the newest whole lines of long output when asked to", async () => {
    const { open, stream } = opener((s) => {
      for (let index = 0; index < 100; index++) {
        s.emit("data", Buffer.from(`line ${index}\n`));
      }
      s.emit("close", 0);
    });
    const result = await collectExec(open, "logs", {
      maxStdoutBytes: 20,
      keepNewest: true,
    });
    expect(result.stdout.toString()).toBe("line 98\nline 99\n");
    expect(result).toMatchObject({ code: 0, dropped: true });
    expect(stream.close).not.toHaveBeenCalled();
  });

  it("collects stdout, stderr and the exit code", async () => {
    const { open, commands } = opener((s) => {
      s.emit("data", Buffer.from("he"));
      s.emit("data", Buffer.from("llo"));
      s.stderr.emit("data", Buffer.from("warn"));
      s.emit("close", 3);
    });
    const result = await collectExec(open, "echo hello");
    expect(commands).toEqual(["echo hello"]);
    expect(result.stdout.toString()).toBe("hello");
    expect(result.stderr).toBe("warn");
    expect(result.code).toBe(3);
  });

  it("treats a missing exit code as 0", async () => {
    const { open } = opener((s) => s.emit("close", null));
    expect((await collectExec(open, "true")).code).toBe(0);
  });

  it("writes stdin before output arrives", async () => {
    const { open, stream } = opener((s) => s.emit("close", 0));
    await collectExec(open, "cat", { stdin: "pw\n" });
    expect(stream.write).toHaveBeenCalledWith("pw\n");
  });

  it("stops at the stdout limit and closes the channel", async () => {
    const { open, stream } = opener((s) => {
      s.emit("data", Buffer.alloc(8));
      s.emit("data", Buffer.alloc(8));
      s.emit("close", 0);
    });
    const result = await collectExec(open, "big", { maxStdoutBytes: 10 });
    expect(result.exceededLimit).toBe(true);
    expect(result.code).toBe(1);
    expect(result.stdout.length).toBe(8);
    expect(result.stderr).toBe("Command output exceeds 10 bytes");
    expect(stream.close).toHaveBeenCalled();
  });

  it("resolves code 1 when the channel does not open", async () => {
    const open: OpenExec = (_command, callback) =>
      callback(new Error("No channel"), undefined as never);
    expect(await collectExec(open, "x")).toEqual({
      stdout: Buffer.alloc(0),
      stderr: "No channel",
      code: 1,
    });
  });

  it("resolves code 1 on a stream error and keeps earlier stderr", async () => {
    const { open } = opener((s) => {
      s.stderr.emit("data", Buffer.from("first"));
      s.emit("error", new Error("reset"));
      s.emit("close", 0);
    });
    const result = await collectExec(open, "x");
    expect(result.code).toBe(1);
    expect(result.stderr).toBe("first");
  });
});

describe("sudo helpers", () => {
  it("builds the stdin sudo command and password line", () => {
    expect(sudoStdinCommand("ls '/root'")).toBe(
      "sudo -S -p '' ls '/root' 2>&1",
    );
    expect(sudoStdin("pw")).toBe("pw\n");
  });

  it("strips a leading prompt only at the start of binary output", () => {
    const out = stripSudoPromptPrefix(
      Buffer.from("[sudo] password for bob: data [sudo] password for x: "),
    );
    expect(out.toString()).toBe("data [sudo] password for x: ");
    expect(stripSudoPromptPrefix(Buffer.from("plain")).toString()).toBe(
      "plain",
    );
  });

  it("strips every prompt from text output", () => {
    expect(
      stripSudoPrompts(
        "[sudo] password for bob: total 0\n[sudo] password for bob: x",
      ),
    ).toBe("total 0\nx");
  });

  it("spots a wrong password in any output", () => {
    expect(isSudoPasswordRejected("", "Sorry, try again.")).toBe(true);
    expect(isSudoPasswordRejected("sudo: 3 incorrect password attempts")).toBe(
      true,
    );
    expect(isSudoPasswordRejected("total 0", "")).toBe(false);
  });
});
