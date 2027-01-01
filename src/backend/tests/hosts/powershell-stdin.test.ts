import { EventEmitter } from "node:events";
import type { Client } from "ssh2";
import { describe, expect, it } from "vitest";
import { execPowerShell } from "../../hosts/commands.js";

/** A host that answers every command and remembers what it was sent. */
function host() {
  const sent: { command: string; stdin?: string }[] = [];
  const client = {
    exec(
      command: string,
      _options: object,
      done: (...args: unknown[]) => void,
    ) {
      const entry: (typeof sent)[number] = { command };
      sent.push(entry);
      const stream = Object.assign(new EventEmitter(), {
        stderr: new EventEmitter(),
        destroy: () => undefined,
        end: (stdin: string) => {
          entry.stdin = stdin;
        },
      });
      done(undefined, stream);
      stream.emit("data", Buffer.from("ok"));
      stream.emit("close", 0);
    },
  } as unknown as Client;
  return { client, sent };
}

const decoded = (command: string) =>
  Buffer.from(command.split(" ").at(-1) ?? "", "base64").toString("utf16le");

describe("execPowerShell", () => {
  it("puts a short script on the command line", async () => {
    const { client, sent } = host();
    await execPowerShell(client, "'hi'");
    expect(decoded(sent[0].command)).toBe("'hi'");
    expect(sent[0].stdin).toBeUndefined();
  });

  it("sends a long script on stdin and reads it from $input", async () => {
    const { client, sent } = host();
    const script = "'x'\n".repeat(3000);
    expect((await execPowerShell(client, script)).stdout).toBe("ok");
    expect(sent[0].stdin).toBe(script);
    const reader = decoded(sent[0].command);
    expect(reader).toContain("$input");
    // A read of its own races PowerShell's and can wait forever.
    expect(reader).not.toContain("[Console]::In");
  });
});
