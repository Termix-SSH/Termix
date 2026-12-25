import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { EditConflictView } from "@/edit-conflict/EditConflictView";

type Value = Record<string, string | null>;
const mine: Value = { name: "mine", key: null, note: "", kind: "same" };
const theirs: Value = { name: "theirs", key: null, note: "x", kind: "same" };

function open(parts: string[]) {
  const answer = vi.fn();
  render(
    <EditConflictView
      question={{ parts, mine, theirs, answer }}
      label={(part) => `label ${part}`}
      text={(value: Value, part) => value[part]}
    />,
  );
  return answer;
}
const button = (name: string) => screen.getByRole("button", { name });
const pick = (part: string, side: string) =>
  fireEvent.click(
    screen
      .getByRole("radiogroup", { name: `label ${part}` })
      .querySelector(`[data-value="${side}"]`)!,
  );

afterEach(() => cleanup());

describe("the question about a field two people changed", () => {
  it("shows both values and saves only after every pick", () => {
    const answer = open(["name", "note"]);
    expect(screen.getByText("mine")).toBeTruthy();
    expect(screen.getByText("theirs")).toBeTruthy();
    expect(screen.getByText("editConflict.empty")).toBeTruthy();
    expect((button("common.save") as HTMLButtonElement).disabled).toBe(true);
    pick("name", "mine");
    expect((button("common.save") as HTMLButtonElement).disabled).toBe(true);
    pick("note", "theirs");
    fireEvent.click(button("common.save"));
    expect(answer).toHaveBeenCalledWith(["note"]);
  });

  it("only says a secret changed", () => {
    open(["key", "kind"]);
    expect(screen.getAllByText("editConflict.changed")).toHaveLength(4);
    expect(screen.queryByText("same")).toBeNull();
  });

  it("picks everything at once, and cancels", () => {
    const answer = open(["name", "note"]);
    fireEvent.click(button("editConflict.takeAllTheirs"));
    fireEvent.click(button("common.save"));
    expect(answer).toHaveBeenLastCalledWith(["name", "note"]);
    fireEvent.click(button("editConflict.keepAllMine"));
    fireEvent.click(button("common.save"));
    expect(answer).toHaveBeenLastCalledWith([]);
    fireEvent.click(button("common.cancel"));
    expect(answer).toHaveBeenLastCalledWith(null);
  });

  it("can be reached with the keyboard before anything is picked", () => {
    open(["name"]);
    const group = screen.getByRole("radiogroup", { name: "label name" });
    expect(group.querySelector('[tabindex="0"]')).toBeTruthy();
  });
});
