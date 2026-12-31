import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { closeRowProps, middleClickClose } from "@/components/close-row";

afterEach(cleanup);

const middle = { button: 1 };
const auxClick = (element: Element) =>
  fireEvent(
    element,
    new MouseEvent("auxclick", { bubbles: true, cancelable: true, ...middle }),
  );

function List({ onClose }: { onClose: (id: string) => void }) {
  return (
    <ul>
      {["one", "two"].map((id) => (
        <li key={id} {...closeRowProps(() => onClose(id))}>
          <button>{id}</button>
          {id === "one" && <input aria-label="name" />}
          {id === "one" &&
            createPortal(<button>in a dialog</button>, document.body)}
        </li>
      ))}
    </ul>
  );
}

describe("closeRowProps", () => {
  it("closes on a middle click and stops autoscroll and paste", () => {
    const onClose = vi.fn();
    render(<List onClose={onClose} />);
    const row = screen.getByText("one");
    expect(fireEvent.mouseDown(row, middle)).toBe(false);
    expect(fireEvent.mouseUp(row, middle)).toBe(false);
    auxClick(row);
    expect(onClose).toHaveBeenCalledExactlyOnceWith("one");
  });

  it("leaves other mouse buttons alone", () => {
    const onClose = vi.fn();
    render(<List onClose={onClose} />);
    const row = screen.getByText("one");
    expect(fireEvent.mouseDown(row, { button: 0 })).toBe(true);
    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, button: 2 }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Delete and moves the focus to the next row", () => {
    const onClose = vi.fn();
    render(<List onClose={onClose} />);
    screen.getByText("one").focus();
    fireEvent.keyDown(screen.getByText("one"), { key: "Delete" });
    expect(onClose).toHaveBeenCalledExactlyOnceWith("one");
    expect(document.activeElement).toBe(screen.getByText("two"));
  });

  it("keeps Delete for a name being typed", () => {
    const onClose = vi.fn();
    render(<List onClose={onClose} />);
    fireEvent.keyDown(screen.getByLabelText("name"), { key: "Delete" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("ignores what happens in a portal the row opened", () => {
    const onClose = vi.fn();
    render(<List onClose={onClose} />);
    auxClick(screen.getByText("in a dialog"));
    fireEvent.keyDown(screen.getByText("in a dialog"), { key: "Delete" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("adds nothing to a row that cannot close", () => {
    expect(closeRowProps()).toEqual({});
    expect(middleClickClose()).toEqual({});
  });
});
