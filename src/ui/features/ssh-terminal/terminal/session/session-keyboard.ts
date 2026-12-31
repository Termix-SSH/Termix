import { onTyped } from "@/features/ssh-terminal/terminal/session/typed-input";
import type { Terminal } from "@xterm/xterm";
import type { SessionBase } from "./session-base";
import { KittyKeyboard } from "../keyboard/kitty-keyboard";

/** The kitty keyboard protocol for a session, unless the host turned it off. */
export function createSessionKeyboard(
  s: SessionBase,
  term: Terminal,
): KittyKeyboard {
  return new KittyKeyboard(term, {
    enabled: () => s.env.config.kittyKeyboard !== false,
    reply: (data) => void s.send({ type: "input", data }),
    macOptionIsMeta: () => !!s.env.config.macOptionIsMeta,
    send: (data, legacy) => {
      if (legacy === null) void s.send({ type: "input", data });
      else if (s.ws) onTyped(s, s.ws, data, legacy);
    },
  });
}
