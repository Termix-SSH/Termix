import { describe, expect, it } from "vitest";
import { OutputPipeline } from "../../../../features/ssh-terminal/terminal/session/output-pipeline";
import { highlightTerminalOutput } from "../../../../features/ssh-terminal/lib/terminal-syntax-highlighter";

const A = "\x1b]133;A\x07";
const C = "\x1b]133;C\x1b\\";
const line = "ERROR failed to reach 10.0.0.7\r\n";

describe("highlighting around a shell's marks", () => {
  it("colors the text between them and leaves the marks as they are", () => {
    const colored = highlightTerminalOutput(line);
    expect(colored).not.toBe(line);
    const pipeline = new OutputPipeline(() => ({ syntaxHighlighting: true }));
    expect(pipeline.process(C + line + A)).toBe(C + colored + A);
    expect(pipeline.process(line)).toBe(colored);
  });

  it("still leaves a chunk with any other control string alone", () => {
    const pipeline = new OutputPipeline(() => ({ syntaxHighlighting: true }));
    const title = `\x1b]0;title\x07${line}`;
    expect(pipeline.process(title)).toBe(title);
  });

  it("colors the output of a pasted command that comes in one chunk", () => {
    const pipeline = new OutputPipeline(() => ({ syntaxHighlighting: true }));
    const echoed = "\r\x1b[C\x1b[Cecho ERROR 10.0.0.7\r\n\x1b[?2004l\r";
    const prompt = "\x1b[?2004huser@host:~$ ";
    expect(pipeline.process(echoed + line + prompt)).toBe(
      echoed + highlightTerminalOutput(line) + prompt,
    );
    expect(pipeline.process(prompt)).toBe(prompt);
  });

  it("changes nothing when it is off", () => {
    const pipeline = new OutputPipeline(() => ({ syntaxHighlighting: false }));
    expect(pipeline.process(C + line + A)).toBe(C + line + A);
  });
});
