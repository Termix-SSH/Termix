import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AddButton, Button, ButtonGroup } from "@/components/button";
import { buttonVariants } from "@/components/button-variants";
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

it("has no box around a link, whatever its size", () => {
  render(<Button variant="link">Docs</Button>);
  const { classList } = screen.getByRole("button", { name: "Docs" });
  expect(classList.contains("px-0")).toBe(true);
  expect(classList.contains("px-3")).toBe(false);
  expect(classList.contains("h-control")).toBe(false);
});

describe("Button colors", () => {
  // Some themes have a solid primary that plain text vanishes on.
  it.each(["normal", "outline", "secondary", "primary", "default"] as const)(
    "%s uses the primary text color wherever it is on primary",
    (variant) => {
      const classes = buttonVariants({ variant }).split(" ");
      const states = classes.filter((c) => c.endsWith("bg-primary"));
      expect(states.length).toBeGreaterThan(0);
      for (const state of states) {
        expect(classes).toContain(
          state.replace("bg-primary", "text-primary-fg"),
        );
      }
    },
  );

  it("can still be read on primary while disabled", () => {
    render(
      <Button variant="primary" disabled>
        Save
      </Button>,
    );
    const { classList } = screen.getByRole("button", { name: "Save" });
    expect(classList.contains("disabled:text-primary-fg")).toBe(true);
    expect(classList.contains("disabled:text-fg-dim")).toBe(false);
  });
});

describe("ButtonGroup", () => {
  const items = [
    { value: "everyone", label: "Everyone" },
    { value: "admin", label: "Admin" },
    { value: "user", label: "User", disabled: true },
  ] as const;
  type Choice = (typeof items)[number]["value"];

  it("marks the chosen item and reports a pick", () => {
    const onChange = vi.fn();
    render(
      <ButtonGroup<Choice>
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
    render(
      <ButtonGroup<Choice> value="admin" onChange={onChange} items={items} />,
    );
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

  it("sends the form around it only without a click of its own", () => {
    const send = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault(),
    );
    const click = vi.fn();
    render(
      <form onSubmit={send}>
        <Button onClick={click}>Browse</Button>
        <Button type="submit" onClick={click}>
          Save
        </Button>
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(2);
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
