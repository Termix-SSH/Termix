import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hookForProgram,
  powershellArgs,
  probeShell,
  readProbe,
  typedHook,
} from "../../../features/ssh-terminal/shell-hooks.js";
import {
  ShellSetup,
  type SetupResult,
} from "../../../features/ssh-terminal/shell-setup.js";

describe("asking for the login shell", () => {
  it.each([
    ["tmxsh/5.2.15(1)-release////", { shell: "bash" }],
    ["motd\r\ntmxsh//5.9///\r\n", { shell: "zsh" }],
    ["tmxsh///3.7.1//", { shell: "fish" }],
    ["tmxsh////Core/", { shell: "powershell", program: "pwsh" }],
    ["tmxsh////Desktop/", { shell: "powershell", program: "powershell" }],
  ])("knows %j", (output, shell) => expect(readProbe(output)).toEqual(shell));

  it.each([
    "tmxsh/////",
    '"tmxsh/$BASH_VERSION/$ZSH_VERSION/$FISH_VERSION/$PSEdition/"',
    "% Invalid input detected at '^' marker.",
    "",
  ])("leaves %j alone", (output) => expect(readProbe(output)).toBeNull());

  function connection(answer: string | null) {
    const stream = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      close: vi.fn(),
    });
    const conn = {
      exec: (
        _command: string,
        callback: (e: undefined, s: unknown) => void,
      ) => {
        callback(undefined, stream);
        if (answer === null) return;
        queueMicrotask(() => {
          stream.emit("data", Buffer.from(answer));
          stream.emit("close", 0);
        });
      },
    };
    return { conn: conn as never, stream };
  }

  it("asks over its own channel", async () => {
    const { conn } = connection("tmxsh//5.9///");
    await expect(probeShell(conn)).resolves.toEqual({ shell: "zsh" });
  });

  it("gives up on a server that never answers", async () => {
    vi.useFakeTimers();
    const { conn, stream } = connection(null);
    const asked = probeShell(conn);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(asked).resolves.toBeNull();
    expect(stream.close).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("gives up when the channel is refused", async () => {
    const conn = {
      exec: (_c: string, callback: (e: Error) => void) =>
        callback(new Error("no channels")),
    };
    await expect(probeShell(conn as never)).resolves.toBeNull();
  });
});

describe("the hook", () => {
  it.each(["bash", "zsh", "fish"] as const)(
    "is one line %s can take at a prompt",
    (shell) => {
      const line = typedHook(shell, "n0");
      expect(line).toMatch(/^ test -n/);
      expect(line.endsWith("\r")).toBe(true);
      expect(line.slice(0, -1)).not.toMatch(/[\r\n]/);
      // Shells expand any other "!" while the line is typed.
      expect(line).not.toMatch(/!(?![= ])/);
      expect(line.split("'")).toHaveLength(3);
      // The line itself must not look like the mark it answers with.
      expect(line).not.toContain("\x1b");
    },
  );

  it("leaves the history of a zsh that keeps no history file", () => {
    const line = typedHook("zsh", "n0");
    expect(line).toContain("if [[ ! -o hist_ignore_space ]]");
    expect(line).toContain("|| unset HISTFILE");
  });

  it("is picked by the program a local shell starts", () => {
    expect(hookForProgram("/bin/bash")).toBe("bash");
    expect(hookForProgram("/opt/homebrew/bin/fish")).toBe("fish");
    expect(hookForProgram("C:\\Windows\\System32\\wsl.exe")).toBe("bash");
    expect(hookForProgram("powershell.exe")).toBe("powershell");
    expect(hookForProgram("/bin/dash")).toBeNull();
    expect(hookForProgram("cmd.exe")).toBeNull();
  });

  it("goes to PowerShell as an argument that fits a Windows command line", () => {
    const args = powershellArgs("powershell");
    expect(args).not.toContain("-Login");
    expect(powershellArgs("pwsh")[0]).toBe("-Login");
    expect(args.join(" ").length).toBeLessThan(8000);
    const script = Buffer.from(args.at(-1)!, "base64").toString("utf16le");
    expect(script).toContain("133;A");
  });
});

/**
 * Runs bash on a pty and passes its text through. It is its own process
 * because node-pty can crash the worker threads vitest uses.
 */
const PTY_RELAY = `
const [file, cwd] = process.argv.slice(1);
const pty = require("node-pty").spawn("bash", ["--rcfile", file, "-i"], {
  cwd, cols: 200, rows: 24,
  env: { PATH: process.env.PATH, HOME: cwd, TERM: "xterm-256color" },
});
pty.onData((data) => process.stdout.write(data));
process.stdin.on("data", (data) => pty.write(String(data)));
process.stdin.on("end", () => pty.kill());
pty.onExit(() => process.exit(0));
`;

// The other shells run in containers by hand; bash is on every CI machine.
describe.skipIf(process.platform === "win32")("in a real bash", () => {
  const stops: Array<() => void> = [];
  afterEach(() => stops.splice(0).forEach((stop) => stop()));

  async function start(bashrc: string) {
    const home = mkdtempSync(path.join(tmpdir(), "tmx-hook-"));
    const rcFile = path.join(home, ".bashrc");
    writeFileSync(rcFile, bashrc);
    const pty = spawn(process.execPath, ["-e", PTY_RELAY, rcFile, home]);
    pty.stdout.setEncoding("utf8");
    stops.push(() => pty.stdin.end());
    let shown = "";
    const result = new Promise<SetupResult>((resolve) => {
      const setup = new ShellSetup({
        shell: "bash",
        write: (data) => pty.stdin.write(data),
        show: (text) => (shown += text),
        onDone: resolve,
      });
      pty.stdout.on("data", (data: string) => (shown += setup.output(data)));
    });
    const until = (text: string | RegExp) =>
      vi.waitFor(() => expect(shown).toMatch(text), { timeout: 8_000 });
    return { pty, home, result, until, shown: () => shown };
  }

  it("marks commands with their exit code and folder, out of sight", async () => {
    const shell = await start("PS1='box$ '\nHISTFILE=$HOME/.hist\n");
    expect(await shell.result).toBe("ready");
    expect(shell.shown()).not.toContain("__tmx");
    shell.pty.stdin.write("cd /usr; (exit 7)\r");
    await shell.until(
      /\]133;C\x07[^]*\]133;D;7\x07[^]*\]7;file:\/\/[^/]*\/usr\x07[^]*\]133;A\x07/,
    );
    shell.pty.stdin.write("history; echo status=$?\r");
    await shell.until(/status=0\r\n/);
    expect(shell.shown()).not.toContain("__tmx");
    const closed = new Promise((resolve) => shell.pty.on("close", resolve));
    shell.pty.stdin.write("exit\r");
    await closed;
    expect(readFileSync(path.join(shell.home, ".hist"), "utf8")).not.toContain(
      "tmx",
    );
  }, 20_000);

  it("keeps a prompt command that was there, with the exit code it wants", async () => {
    const shell = await start(
      "PS1='box$ '\nPROMPT_COMMAND='echo \"mine=$?\"'\n",
    );
    expect(await shell.result).toBe("ready");
    shell.pty.stdin.write("(exit 3)\r");
    await shell.until(/mine=3/);
    await shell.until(/\]133;D;3\x07/);
  }, 20_000);

  it("changes nothing where PROMPT_COMMAND is locked", async () => {
    const shell = await start("PS1='box$ '\nreadonly PROMPT_COMMAND=:\n");
    expect(await shell.result).toBe("ready");
    shell.pty.stdin.write("echo fine\r");
    await shell.until(/fine\r\n/);
    expect(shell.shown()).not.toMatch(/\]133;/);
  }, 20_000);
});
