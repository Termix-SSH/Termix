import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  tmuxCommand,
  tmuxSessions,
} from "../../../features/ssh-terminal/tmux-sessions.js";

type Answer = { stdout?: string; code: number };

/** A host that answers each command, and keeps what was typed and run. */
function host(answer: (command: string) => Answer) {
  const typed: string[] = [];
  const ran: string[] = [];
  return {
    typed,
    ran,
    termixShellKey: "k",
    write: (text: string) => void typed.push(text),
    exec: async (command: string) => {
      ran.push(command);
      const { stdout = "", code } = answer(command);
      return { stdout, stderr: "", code };
    },
  };
}

const ROWS = "1700 1800 2 0 main\n1900 1950 1 1 my notes\n";
const linux = (command: string): Answer => {
  if (command.includes("-V")) return { stdout: "tmux 3.5a\n", code: 0 };
  return command.includes("list-sessions")
    ? { stdout: ROWS, code: 0 }
    : { code: 0 };
};

describe("tmux on a host", () => {
  it("lists the sessions, with a name that has a space", async () => {
    const found = await tmuxSessions.detect(host(linux));
    expect(found.available).toBe(true);
    expect(found.sessions).toEqual([
      {
        name: "main",
        created: 1700,
        lastActivity: 1800,
        windows: 2,
        attachedClients: 0,
      },
      {
        name: "my notes",
        created: 1900,
        lastActivity: 1950,
        windows: 1,
        attachedClients: 1,
      },
    ]);
  });

  it("says when tmux is missing, and when nothing runs yet", async () => {
    expect(await tmuxSessions.detect(host(() => ({ code: 127 })))).toEqual({
      available: false,
      sessions: [],
    });
    const idle = host((command) =>
      command.includes("-V") ? { stdout: "tmux 3.5a", code: 0 } : { code: 1 },
    );
    expect(await tmuxSessions.detect(idle)).toEqual({
      available: true,
      sessions: [],
    });
  });

  it("types one line that fits what macOS takes, for a new and an old one", async () => {
    const box = host(linux);
    await tmuxSessions.attachOrCreate(box, undefined, "termix-12-abcd");
    await tmuxSessions.attachOrCreate(box, "it's mine");
    expect(box.typed).toHaveLength(2);
    expect(box.typed[0]).toContain("new-session -d -s termix-12-abcd");
    expect(box.typed[1]).not.toContain("new-session");
    for (const line of box.typed) {
      expect(line).toMatch(/ && exit\r$/);
      expect(line.length).toBeLessThan(1024);
    }
    expect(box.ran.at(-1)).toContain("bind-key");
  });

  it("uses the Windows form for psmux, and refuses a name it can't quote", async () => {
    const box = host((command) =>
      command.includes("-V")
        ? { stdout: "psmux 3.3\r\n", code: 0 }
        : { code: 0 },
    );
    await tmuxSessions.attachOrCreate(box, "my notes");
    expect(box.typed[0]).toMatch(/^tmux -u .*"=my notes"\r$/);
    expect(() => tmuxCommand("windows", ["attach", "a$(calc)"])).toThrow();
  });
});

const hasTmux = spawnSync("tmux", ["-V"]).status === 0;
describe.skipIf(!hasTmux)("with a real tmux", () => {
  const home = mkdtempSync(join(tmpdir(), "termix-tmux-"));
  const env = { ...process.env, TMUX_TMPDIR: home, TMUX: "" };
  afterAll(() => {
    spawnSync("tmux", ["kill-server"], { env });
    rmSync(home, { recursive: true, force: true });
  });
  const real = {
    termixShellKey: "r",
    write: () => {},
    exec: (command: string) =>
      new Promise<{ stdout: string; stderr: string; code: number }>((done) =>
        execFile("sh", ["-c", command], { env }, (error, stdout, stderr) =>
          done({ stdout, stderr, code: error ? 1 : 0 }),
        ),
      ),
  };

  it("finds a session by its odd name and takes the mouse keys", async () => {
    // No $ in it: tmux 3.4 renames such a session.
    const name = "it's (HOME); a|b";
    await real.exec(
      tmuxCommand("posix", ["new-session", "-d", "-s", name, "sleep 60"]),
    );
    const { sessions } = await tmuxSessions.detect(real);
    expect(sessions.map((session) => session.name)).toEqual([name]);
    await tmuxSessions.attachOrCreate(real, name);
    const keys = await real.exec("tmux list-keys -T copy-mode");
    expect(keys.stdout).toContain("copy-pipe-no-clear");
  });
});
