import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { moveBetweenTabs } from "@/components/frame-kit";

it("moves along a row of tabs with the arrow keys", () => {
  render(
    <div role="tablist" onKeyDown={moveBetweenTabs}>
      {["a", "b", "c"].map((name) => (
        <div key={name} role="tab" tabIndex={0}>
          {name}
        </div>
      ))}
    </div>,
  );
  const press = (key: string) => {
    fireEvent.keyDown(document.activeElement!, { key });
    return document.activeElement?.textContent;
  };
  screen.getByText("a").focus();
  expect(press("ArrowRight")).toBe("b");
  expect(press("End")).toBe("c");
  expect(press("Home")).toBe("a");
});
