import { afterEach, describe, expect, it } from "vitest";
import { Terminal } from "@xterm/xterm";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Android IME composition", () => {
  let terminal: Terminal | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    terminal?.dispose();
    container?.remove();
    terminal = undefined;
    container = undefined;
  });

  it("forwards a shorter Vietnamese replacement to the shell", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    terminal = new Terminal();
    terminal.open(container);

    const input: string[] = [];
    terminal.onData((data) => input.push(data));

    const textarea = terminal.textarea!;
    textarea.value = "Hoar";
    textarea.selectionStart = textarea.value.length;
    textarea.selectionEnd = textarea.value.length;
    textarea.dispatchEvent(new CompositionEvent("compositionstart"));
    textarea.dispatchEvent(
      new CompositionEvent("compositionupdate", { data: "Hoar" }),
    );
    await tick();

    textarea.value = "Hỏa";
    textarea.selectionStart = textarea.value.length;
    textarea.selectionEnd = textarea.value.length;
    textarea.dispatchEvent(
      new CompositionEvent("compositionupdate", { data: "Hỏa" }),
    );
    await tick();
    textarea.dispatchEvent(new CompositionEvent("compositionend"));
    await tick();

    expect(input.join("")).toBe("\x7f\x7f\x7fỏa");
  });

  it("coalesces rapid textarea changes without dropping or duplicating input", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    terminal = new Terminal();
    terminal.open(container);

    const input: string[] = [];
    terminal.onData((data) => input.push(data));

    const textarea = terminal.textarea!;
    const type = (value: string) => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { keyCode: 229 } as KeyboardEventInit),
      );
      textarea.value = value;
      textarea.selectionStart = value.length;
      textarea.selectionEnd = value.length;
    };

    type("t");
    type("te");
    type("ter");
    type("termix");
    await tick();

    expect(input.join("")).toBe("termix");
  });

  // Gboard deletes the word before the cursor and composes it again.
  it.each([
    ["runbook-", "", "runbook-test"],
    ["cd /etc/", "cd /", "cd /etc/ssh"],
    ["runbook-", "runbook-", "runbook-test"],
  ])("sends %s once when it is composed again", async (typed, left, whole) => {
    container = document.createElement("div");
    document.body.appendChild(container);
    terminal = new Terminal();
    terminal.open(container);
    let shell = "";
    terminal.onData((data) => {
      for (const char of data)
        shell = char === "\x7f" ? shell.slice(0, -1) : shell + char;
    });

    const textarea = terminal.textarea!;
    const set = (value: string) => {
      textarea.value = value;
      textarea.selectionStart = value.length;
      textarea.selectionEnd = value.length;
    };
    const key = () =>
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { keyCode: 229 } as KeyboardEventInit),
      );
    key();
    set(typed);
    await tick();
    expect(shell).toBe(typed);

    key();
    set(left);
    textarea.dispatchEvent(new CompositionEvent("compositionstart"));
    for (let end = left.length + 1; end <= whole.length; end++) {
      set(whole.slice(0, end));
      textarea.dispatchEvent(
        new CompositionEvent("compositionupdate", {
          data: whole.slice(left.length, end),
        }),
      );
      await tick();
      key();
    }
    textarea.dispatchEvent(new CompositionEvent("compositionend"));
    await tick();
    expect(shell).toBe(whole);

    key();
    set(`${whole}s`);
    await tick();
    expect(shell).toBe(`${whole}s`);
  });
});
