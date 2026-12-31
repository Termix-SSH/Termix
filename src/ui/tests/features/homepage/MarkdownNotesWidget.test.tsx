import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { ComponentType } from "react";

const registered = vi.hoisted(
  () => [] as { typeId: string; component: ComponentType<never> }[],
);
vi.mock("@/features/homepage/widgets/WidgetRegistry", () => ({
  registerWidget: (entry: (typeof registered)[number]) =>
    registered.push(entry),
}));

import "@/features/homepage/widgets/MarkdownNotesWidget";

afterEach(cleanup);

function draw(content: string): HTMLElement {
  const Widget = registered[0].component as unknown as ComponentType<
    Record<string, unknown>
  >;
  return render(
    <Widget
      widget={{ id: 1, typeId: "markdown", title: "Notes", config: {} }}
      config={{ content, renderMarkdown: true }}
      isReadOnly
    />,
  ).container;
}

it("draws headings, lists and inline formats", () => {
  const box = draw(
    "# One\n## Two\n### Three\n- dot\n2. count\n\n**bold** and *it* and `a*b*c`",
  );
  expect(box.querySelector("h1")?.textContent).toBe("One");
  expect(box.querySelector("h2")?.textContent).toBe("Two");
  expect(box.querySelector("h3")?.textContent).toBe("Three");
  expect([...box.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
    "dot",
    "count",
  ]);
  expect(box.querySelector("br")).not.toBeNull();
  expect(box.querySelector("strong")?.textContent).toContain("bold");
  expect(box.querySelector("code")?.textContent).toBe("a*b*c");
});

it("shows HTML in a note as text", () => {
  const box = draw("<img src=x onerror=alert(1)> **<b>x</b>**");
  expect(box.querySelector("img")).toBeNull();
  expect(box.querySelector("b")).toBeNull();
  expect(box.querySelector("p")?.textContent).toContain("<img src=x");
  expect(box.querySelector("strong")?.textContent).toBe("<b>x</b>");
});

it("edits from the keyboard, starting from the current note", () => {
  const Widget = registered[0].component as unknown as ComponentType<
    Record<string, unknown>
  >;
  const save = vi.fn();
  const widget = { id: 1, typeId: "markdown", title: "Notes", config: {} };
  const view = render(
    <Widget
      widget={widget}
      config={{ content: "old" }}
      onConfigUpdate={save}
    />,
  );
  // Changed somewhere else after the widget was drawn.
  view.rerender(
    <Widget
      widget={widget}
      config={{ content: "new" }}
      onConfigUpdate={save}
    />,
  );
  fireEvent.keyDown(view.getByRole("group"), { key: "Enter" });
  const box = view.getByRole("textbox") as HTMLTextAreaElement;
  expect(box.value).toBe("new");
  fireEvent.blur(box);
  expect(save).not.toHaveBeenCalled();

  fireEvent.doubleClick(view.getByRole("group"));
  fireEvent.change(view.getByRole("textbox"), { target: { value: "typed" } });
  fireEvent.blur(view.getByRole("textbox"));
  expect(save).toHaveBeenCalledWith({ content: "typed" });
});
