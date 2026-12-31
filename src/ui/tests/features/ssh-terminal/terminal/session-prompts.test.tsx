import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
const broadcast = vi.hoisted(() => vi.fn(async () => {}));
vi.mock(
  "@/features/ssh-terminal/terminal-tools/broadcast/broadcast-store",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    sendToBroadcastGroup: broadcast,
  }),
);
const writeText = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/features/ssh-terminal/terminal/session/clipboard", () => ({
  sessionClipboard: () => ({ writeTextToClipboard: writeText }),
}));

import { SessionPrompts } from "@/features/ssh-terminal/terminal/view/SessionPrompts";
import { rememberUsername } from "@/lib/ask-username";
import { fixture } from "./session-fixture";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function show(inBroadcast = false) {
  const f = fixture({ id: 7, name: "web" });
  render(
    <SessionPrompts
      session={f.session}
      backgroundColor="black"
      inBroadcast={inBroadcast}
    />,
  );
  return f.session;
}
const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

describe("asking for a username", () => {
  it("connects only with a valid name, and offers earlier ones", () => {
    rememberUsername(7, "site-1");
    const session = show();
    const submit = vi.spyOn(session, "submitUsername").mockReturnValue();
    act(() => session.set({ askingUsername: true }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "-x" } });
    expect(button("terminal.askUsername.connect").disabled).toBe(true);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(button("site-1"));
    fireEvent.click(button("terminal.askUsername.connect"));
    expect(submit).toHaveBeenCalledWith("site-1", expect.any(Function));
  });

  it("says it was cancelled", () => {
    const session = show();
    const setError = vi.spyOn(session, "setError").mockReturnValue();
    act(() => session.set({ askingUsername: true }));
    fireEvent.click(button("common.cancel"));
    expect(setError).toHaveBeenCalledWith("terminal.askUsername.cancelled");
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("sending Ctrl and a letter", () => {
  it.each([
    ["this terminal", false],
    ["the broadcast group", true],
  ])("goes to %s", (_label, inBroadcast) => {
    const session = show(inBroadcast);
    const send = vi.spyOn(session, "sendUserInput").mockReturnValue();
    act(() => session.set({ customKeyOpen: true }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(session.state.customKeyOpen).toBe(true);
    fireEvent.change(input, { target: { value: "C" } });
    fireEvent.click(button("terminalTools.broadcast.send"));
    if (inBroadcast) {
      expect(broadcast).toHaveBeenCalledWith("\x03", { raw: true });
      expect(send).not.toHaveBeenCalled();
    } else {
      expect(send).toHaveBeenCalledWith("\x03");
      expect(broadcast).not.toHaveBeenCalled();
    }
    expect(session.state.customKeyOpen).toBe(false);
  });
});

describe("a link in the terminal", () => {
  const url = "https://example.com/a";

  it("opens in a tab that can't reach Termix", () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const session = show();
    act(() => session.set({ linkDialog: url }));
    expect(screen.getByText(url)).toBeTruthy();
    fireEvent.click(button("terminal.linkDialogOpen"));
    expect(open).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
    expect(session.state.linkDialog).toBeNull();
  });

  it("can be copied", () => {
    const session = show();
    act(() => session.set({ linkDialog: url }));
    fireEvent.click(button("terminal.linkDialogCopy"));
    expect(writeText).toHaveBeenCalledWith(url);
    expect(session.state.linkDialog).toBeNull();
  });
});
