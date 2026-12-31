import { expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";

vi.stubGlobal("WebSocket", { OPEN: 1 });

function typed(line: string) {
  const { session, socket } = fixture({ id: 1 });
  session.env.user = { ...session.env.user, commandAutocomplete: true };
  session.autocomplete.history = ["cat test.txt", "systemctl status"];
  session.tracker.command = line;
  session.autocomplete.handleKey(new KeyboardEvent("keydown", { key: "Tab" }));
  return socket.send.mock.calls.map(
    ([raw]) => (JSON.parse(raw as string) as { data: string }).data,
  );
}

it("sends Tab to the shell once the command name is typed", () => {
  expect(typed("cat te")).toEqual(["\t"]);
  expect(typed("cd /us")).toEqual(["\t"]);
});

it("completes a command name from history", () => {
  expect(typed("syst").join("")).toBe("emctl status");
});
