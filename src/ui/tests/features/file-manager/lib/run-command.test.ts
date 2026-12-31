import { describe, expect, it } from "vitest";
import { runCommand } from "@/features/file-manager/lib/run-command";

describe("runCommand", () => {
  it("leaves a plain name readable", () => {
    expect(runCommand("backup-2.sh")).toBe("./backup-2.sh");
    expect(runCommand("sauvegarde_été.sh")).toBe("./sauvegarde_été.sh");
  });

  it("quotes a name the shell would split or act on", () => {
    expect(runCommand("my script.sh")).toBe("'./my script.sh'");
    expect(runCommand("a;b.sh")).toBe("'./a;b.sh'");
    expect(runCommand("it's $HOME.sh")).toBe(`'./it'\\''s $HOME.sh'`);
  });
});
