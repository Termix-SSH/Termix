import { describe, expect, it } from "vitest";
import { tmuxScrollScript } from "../../../features/ssh-terminal/tmux-scroll.js";

describe("tmuxScrollScript", () => {
  it("enters copy mode and scrolls up", () => {
    const command = tmuxScrollScript("main", "up", 6);
    expect(command).toMatch(/^PATH=/);
    expect(command).toContain("copy-mode -e -t '=main:'");
    expect(command).toContain("-X -N 6 scroll-up");
  });

  it("only scrolls down, without entering copy mode", () => {
    const command = tmuxScrollScript("main", "down", 3);
    expect(command).not.toContain("copy-mode");
    expect(command).toContain("-X -N 3 scroll-down");
  });

  it("quotes the session name and caps the line count", () => {
    const command = tmuxScrollScript("a'; rm -rf /", "up", 9999);
    expect(command).toContain(`-t '=a'\\''; rm -rf /:'`);
    expect(command).toContain("-N 200 ");
  });
});
