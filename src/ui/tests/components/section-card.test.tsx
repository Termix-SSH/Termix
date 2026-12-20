import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { FormRow, StickyFooter } from "@/components/form-row";
import { List, ListRow } from "@/components/list";
import { Input } from "@/components/input";
import { Card } from "@/components/card";
import {
  AdvancedBlock,
  FakeSwitch,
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

  it("keeps a list rounded inside its padded body", () => {
    render(
      <SectionCard title="Providers">
        <List label="Providers">
          <ListRow title="Example" />
        </List>
      </SectionCard>,
    );
    expect(screen.getByRole("group", { name: "Providers" })).toHaveClass(
      "rounded-card",
    );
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
describe("FakeSwitch", () => {
  it("takes its name from the setting row around it", () => {
    render(
      <SettingRow label="Enable tunnels">
        <FakeSwitch />
      </SettingRow>,
    );
    expect(screen.getByRole("switch", { name: "Enable tunnels" })).toBeTruthy();
  });

  it("prefers its own label", () => {
    render(
      <SettingRow label="Row">
        <FakeSwitch aria-label="Own name" />
      </SettingRow>,
    );
    expect(screen.getByRole("switch", { name: "Own name" })).toBeTruthy();
  });
});

describe("Input", () => {
  it("takes its name from the setting row around it", () => {
    render(
      <SettingRow label="Check interval">
        <Input type="number" />
      </SettingRow>,
    );
    expect(
      screen.getByRole("spinbutton", { name: "Check interval" }),
    ).toBeTruthy();
  });

  it("keeps its own label", () => {
    render(
      <SettingRow label="Row">
        <label htmlFor="port">Port</label>
        <Input id="port" />
        <Input aria-label="Own name" />
      </SettingRow>,
    );
    expect(screen.getByRole("textbox", { name: "Port" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Own name" })).toBeTruthy();
  });
});

describe("Card scrolling", () => {
  it("is a tab stop only while its body overflows", async () => {
    const size = (name: string, value: () => number) =>
      vi
        .spyOn(HTMLElement.prototype, name as "scrollHeight", "get")
        .mockImplementation(value);
    let content = 100;
    size("clientHeight", () => 100);
    size("scrollHeight", () => content);
    const card = (rows: number) => (
      <Card title="Activity">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i}>row {i}</div>
        ))}
      </Card>
    );
    const view = render(card(1));
    const body = document.querySelector("[data-slot=card-body]")!;
    expect(body).not.toHaveAttribute("tabindex");
    content = 400;
    view.rerender(card(2));
    await waitFor(() => expect(body).toHaveAttribute("tabindex", "0"));
    vi.restoreAllMocks();
  });
});

describe("Card toolbar", () => {
  it("puts a row under the header with a line, above the body", () => {
    render(
      <Card title="Processes" toolbar={<input aria-label="Search" />}>
        <div>rows</div>
      </Card>,
    );
    const bar = document.querySelector("[data-slot=card-toolbar]")!;
    expect(bar).toContainElement(screen.getByLabelText("Search"));
    expect(bar.className).toContain("line-b");
    const body = document.querySelector("[data-slot=card-body]")!;
    expect(
      bar.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("gives a body only card a toolbar too", () => {
    render(
      <Card toolbar={<span>filters</span>}>
        <div>rows</div>
      </Card>,
    );
    expect(document.querySelector("[data-slot=card-toolbar]")).not.toBeNull();
    expect(document.querySelector("[data-slot=card-body]")).not.toBeNull();
  });
});
