import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RowMoveMenu } from "@/sidebar/tree/RowMoveMenu";
import {
  RowMovesContext,
  type RowMoves,
} from "@/sidebar/tree/row-moves-context";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

function open() {
  const moves: RowMoves = {
    canStep: (_key, by) => by > 0,
    step: vi.fn(),
    folders: () => ["", "Lab"],
    moveTo: vi.fn(),
  };
  render(
    <RowMovesContext.Provider value={moves}>
      <RowMoveMenu rowKey="host:1" name="web" />
    </RowMovesContext.Provider>,
  );
  fireEvent.keyDown(screen.getByRole("button"), { key: "Enter" });
  return moves;
}

it("moves a row a step without dragging", () => {
  const moves = open();
  const up = screen.getByRole("menuitem", { name: "common.moveUp" });
  expect(up.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(screen.getByRole("menuitem", { name: "common.moveDown" }));
  expect(moves.step).toHaveBeenCalledWith("host:1", 1);
});

it("moves a row into a folder without dragging", async () => {
  const moves = open();
  fireEvent.keyDown(screen.getByText("hosts.moveToFolder"), {
    key: "ArrowRight",
  });
  const lab = await screen.findByRole("menuitem", { name: "Lab" });
  fireEvent.click(lab);
  expect(moves.moveTo).toHaveBeenCalledWith("host:1", "Lab");
});

it("shows nothing outside the tree", () => {
  const { container } = render(<RowMoveMenu rowKey="host:1" name="web" />);
  expect(container.innerHTML).toBe("");
});
