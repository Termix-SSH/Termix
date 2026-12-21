import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AddButton, Button, ButtonGroup } from "@/components/button";
import { TooltipProvider } from "@/components/tooltip";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

describe("AddButton", () => {
  it("shows the plus and its label, defaulting to Add", () => {
    const onClick = vi.fn();
    render(<AddButton onClick={onClick} />);
    const button = screen.getByRole("button", { name: "common.add" });
    expect(button.querySelector("svg")).toBeTruthy();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("is only the icon with a name when compact", () => {
    render(
      <TooltipProvider>
        <AddButton compact label="Add host" />
      </TooltipProvider>,
    );
    const button = screen.getByRole("button", { name: "Add host" });
    expect(button.textContent).toBe("");
    expect(button.hasAttribute("data-add-button")).toBe(true);
  });
});

describe("ButtonGroup", () => {
  const items = [
    { value: "everyone", label: "Everyone" },
    { value: "admin", label: "Admin" },
    { value: "user", label: "User", disabled: true },
  ] as const;

  it("marks the chosen item and reports a pick", () => {
    const onChange = vi.fn();
    render(
      <ButtonGroup
        label="Set for"
        value="everyone"
        onChange={onChange}
        items={items}
      />,
    );
    const group = screen.getByRole("radiogroup", { name: "Set for" });
    expect(group.className).toContain("rounded-control");
    const radios = screen.getAllByRole("radio");
    expect(radios[0].getAttribute("aria-checked")).toBe("true");
    expect(radios[0].tabIndex).toBe(0);
    expect(radios[1].tabIndex).toBe(-1);
    fireEvent.click(radios[1]);
    expect(onChange).toHaveBeenCalledWith("admin");
  });

  it("moves with the arrow keys and skips items that are off", () => {
    const onChange = vi.fn();
    render(<ButtonGroup value="admin" onChange={onChange} items={items} />);
    const radios = screen.getAllByRole("radio");
    fireEvent.keyDown(radios[1], { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("everyone");
    expect(document.activeElement).toBe(radios[0]);
    fireEvent.keyDown(radios[0], { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("admin");
    fireEvent.keyDown(radios[0], { key: "Tab" });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("names icon only items and shows counts", () => {
    render(
      <TooltipProvider>
        <ButtonGroup<"grid" | "list">
          value="grid"
          onChange={() => {}}
          items={[
            { value: "grid", label: "Grid", icon: <svg />, iconOnly: true },
            { value: "list", label: "List", count: 4 },
          ]}
        />
      </TooltipProvider>,
    );
    expect(screen.getByRole("radio", { name: "Grid" }).textContent).toBe("");
    expect(screen.getByRole("radio", { name: /List/ }).textContent).toBe(
      "List4",
    );
  });

  it("joins plain buttons into one group", () => {
    render(
      <ButtonGroup label="Connect">
        <Button>Connect</Button>
        <Button>More</Button>
      </ButtonGroup>,
    );
    const group = screen.getByRole("group", { name: "Connect" });
    expect(group.getAttribute("data-slot")).toBe("button-group");
    expect(screen.getAllByRole("button")).toHaveLength(2);
    // A long group scrolls inside its box instead of running past it.
    expect(group.className).toContain("max-w-full");
    expect(group.className).toContain("overflow-x-auto");
  });
});
