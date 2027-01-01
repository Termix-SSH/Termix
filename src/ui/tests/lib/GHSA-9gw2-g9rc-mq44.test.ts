import { ClipboardAddon } from "@xterm/addon-clipboard";
import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RobustClipboardProvider } from "@/lib/clipboard-provider";

const SECRET = "copied-password";

function open() {
  const terminal = new Terminal({ allowProposedApi: true });
  const provider = new RobustClipboardProvider();
  terminal.loadAddon(new ClipboardAddon(undefined, provider));
  const sent: string[] = [];
  terminal.onData((data) => sent.push(data));
  const print = (text: string) =>
    new Promise<void>((done) => terminal.write(text, done));
  return { print, sent };
}

describe("GHSA-9gw2-g9rc-mq44 a host never gets the clipboard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["browser", "desktop app"])("in the %s", async (where) => {
    const clipboard = {
      readText: vi.fn(async () => SECRET),
      writeText: vi.fn(async () => {}),
    };
    if (where === "browser") vi.stubGlobal("navigator", { clipboard });
    else vi.stubGlobal("electronClipboard", clipboard);

    const { print, sent } = open();
    await print("\x1b]52;c;?\x07\x1b]52;p;?\x07");

    expect(clipboard.readText).not.toHaveBeenCalled();
    expect(sent.join("")).not.toContain(btoa(SECRET));

    await print(`\x1b]52;c;${btoa("from the host")}\x07`);
    expect(clipboard.writeText).toHaveBeenCalledWith("from the host");
  });
});
