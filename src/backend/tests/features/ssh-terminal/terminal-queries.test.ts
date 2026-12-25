import { describe, expect, it } from "vitest";
import { stripTerminalQueries } from "../../../features/ssh-terminal/terminal-queries.js";

const ESC = "\x1b";

describe("stripTerminalQueries", () => {
  it("drops device attribute and cursor position queries", () => {
    expect(
      stripTerminalQueries(`a${ESC}[cb${ESC}[>c${ESC}[0c${ESC}[6n${ESC}[?6nd`),
    ).toBe("abd");
  });

  it("drops color, version and capability queries", () => {
    expect(
      stripTerminalQueries(
        `x${ESC}]11;?\x07${ESC}]10;?${ESC}\\${ESC}[>q${ESC}P+q544e${ESC}\\${ESC}[?2004$p${ESC}[?uy`,
      ),
    ).toBe("xy");
  });

  it("keeps what draws on screen", () => {
    const drawing = `${ESC}[31mred${ESC}[0m ${ESC}[2J${ESC}[H${ESC}[?25l${ESC}[8;24;80t`;
    expect(stripTerminalQueries(drawing)).toBe(drawing);
  });

  it("drops messages from programs, which are not news any more", () => {
    const keep = `${ESC}]9;4;1;50\x07${ESC}]9;9;C:\\x\x07${ESC}]133;A\x07${ESC}]7;file:///srv\x07`;
    expect(
      stripTerminalQueries(
        `a${ESC}]9;done\x07${ESC}]777;notify;a;b${ESC}\\${ESC}]99;i=1;x\x07${keep}b`,
      ),
    ).toBe(`a${keep}b`);
  });

  it("passes empty values through", () => {
    expect(stripTerminalQueries("")).toBe("");
    expect(stripTerminalQueries(null)).toBeNull();
  });
});
