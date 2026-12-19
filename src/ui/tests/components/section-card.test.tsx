import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { FormRow, StickyFooter } from "@/components/form-row";
import {
  AdvancedBlock,
  SectionCard,
  SectionColumns,
  SettingRow,
} from "@/components/section-card";

afterEach(cleanup);

describe("SectionCard", () => {
  it("is a rounded box with a header line, title and actions", () => {
    render(
      <SectionCard
        title="Where it is"
        actions={<button type="button">Test</button>}
      >
        <FormRow label="Address">
          <input />
        </FormRow>
      </SectionCard>,
    );
    const card = screen
      .getByText("Where it is")
      .closest("[data-slot='section-card']") as HTMLElement;
    expect(card).toHaveClass("rounded-card", "line-box", "bg-frame");
    const head = screen.getByText("Where it is").parentElement as HTMLElement;
    expect(head).toHaveClass("line-b");
    expect(head.textContent).toContain("Test");
    expect(screen.getByLabelText("Address")).toBeTruthy();
  });

  it("puts the label in the label column with the hint under the field", () => {
    render(
      <SectionCard title="Sign in">
        <FormRow label="Username" hint="Who to log in as">
          <input />
        </FormRow>
      </SectionCard>,
    );
    const label = screen.getByText("Username");
    expect(label.className).toContain("@md:w-form-label");
    const field = screen.getByLabelText("Username");
    expect(field.nextElementSibling?.textContent).toBe("Who to log in as");
  });

  it("draws setting rows with the label beside the control", () => {
    render(
      <SectionCard title="Terminal">
        <SettingRow label="Clipboard" description="Copy when I select text">
          <input type="checkbox" />
        </SettingRow>
      </SectionCard>,
    );
    const row = screen
      .getByText("Clipboard")
      .closest("[data-slot='form-row']") as HTMLElement;
    expect(screen.getByText("Clipboard").className).toContain(
      "@md:w-form-label",
    );
    expect(row.textContent).toContain("Copy when I select text");
  });
});

describe("AdvancedBlock", () => {
  it("opens from its header and spans the card's full width", () => {
    const onOpenChange = vi.fn();
    render(
      <SectionCard title="Extras">
        <AdvancedBlock title="More" onOpenChange={onOpenChange}>
          <span>proxy</span>
        </AdvancedBlock>
      </SectionCard>,
    );
    const block = screen
      .getByText("More")
      .closest("[data-slot='advanced-block']") as HTMLDetailsElement;
    expect(block.open).toBe(false);
    expect(block).toHaveClass("bg-content", "-mx-3", "line-t");
    // Search can still find the rows inside while it is closed.
    expect(screen.getByText("proxy")).toBeTruthy();
    fireEvent.click(screen.getByText("More"));
    block.open = true;
    fireEvent(block, new Event("toggle"));
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it("is its own rounded box outside a card", () => {
    render(
      <AdvancedBlock>
        <span>row</span>
      </AdvancedBlock>,
    );
    const block = screen
      .getByText("row")
      .closest("[data-slot='advanced-block']") as HTMLElement;
    expect(block).toHaveClass("rounded-card", "line-box", "bg-frame");
    expect(block).not.toHaveClass("-mx-3");
  });
});

describe("SectionColumns", () => {
  it("puts the side sections in their own column", () => {
    render(
      <SectionColumns side={<span>extras</span>}>
        <span>main</span>
      </SectionColumns>,
    );
    const main = screen.getByText("main").parentElement as HTMLElement;
    const side = screen.getByText("extras").parentElement as HTMLElement;
    expect(main).toHaveClass("@5xl:col-span-3");
    expect(side).toHaveClass("@5xl:col-span-2");
  });
});

describe("StickyFooter", () => {
  it("stays at the bottom with a line above", () => {
    render(
      <StickyFooter>
        <button type="button">Save</button>
      </StickyFooter>,
    );
    const footer = screen.getByText("Save").parentElement as HTMLElement;
    expect(footer).toHaveClass("sticky", "bottom-0");
    expect(footer.dataset.edge).toBe("top");
  });
});
