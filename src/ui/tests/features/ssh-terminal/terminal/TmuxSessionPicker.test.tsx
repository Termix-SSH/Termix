import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@termix-ssh/plugin-sdk/frontend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { TmuxSessionPicker } from "../../../../features/ssh-terminal/terminal/TmuxSessionPicker";

afterEach(cleanup);

function session(name: string, lastActivity: number) {
  return { name, created: 1, lastActivity, windows: 1, attachedClients: 0 };
}

/** The session rows as the picker shows them, top to bottom. */
function rows(
  sessions: ReturnType<typeof session>[],
  onSelect: (name: string) => void = () => {},
) {
  render(
    <TmuxSessionPicker
      isOpen
      sessions={sessions}
      onSelect={onSelect}
      onCreateNew={() => {}}
      onCancel={() => {}}
    />,
  );
  return screen.getAllByText(/^s-/);
}

function shown(sessions: ReturnType<typeof session>[]) {
  return rows(sessions).map((el) => el.textContent);
}

describe("TmuxSessionPicker", () => {
  it("lists the session with the latest activity first", () => {
    // tmux lists sessions by name.
    const listed = [
      session("s-a", 100),
      session("s-b", 300),
      session("s-c", 200),
    ];
    expect(shown(listed)).toEqual(["s-b", "s-c", "s-a"]);
    expect(listed.map((s) => s.name)).toEqual(["s-a", "s-b", "s-c"]);
  });

  it("keeps the name order for sessions with the same time", () => {
    const listed = [
      session("s-a", 200),
      session("s-b", 100),
      session("s-c", 200),
    ];
    expect(shown(listed)).toEqual(["s-a", "s-c", "s-b"]);
  });

  it("puts a session without a time last", () => {
    const listed = [session("s-a", 0), session("s-b", 100)];
    expect(shown(listed)).toEqual(["s-b", "s-a"]);
  });

  it("selects the session of the row that was clicked", () => {
    const onSelect = vi.fn();
    const shownRows = rows(
      [session("s-a", 100), session("s-b", 300), session("s-c", 200)],
      onSelect,
    );
    fireEvent.click(shownRows[0]);
    fireEvent.click(shownRows[2]);
    expect(onSelect.mock.calls).toEqual([["s-b"], ["s-a"]]);
  });
});
