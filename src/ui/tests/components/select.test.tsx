import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Select } from "@/components/select";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

const many = Array.from({ length: 12 }, (_, i) => ({
  value: `h${i}`,
  label: `Host ${i}`,
  group: i < 6 ? "Prod" : "Dev",
}));

describe("Select", () => {
  it("hides the form copy of the select from screen readers", () => {
    const { container } = render(
      <Select aria-label="Protocol" defaultValue="ssh">
        <option value="ssh">SSH</option>
        <option value="rdp">RDP</option>
      </Select>,
    );
    const native = container.querySelector("select");
    expect(native?.getAttribute("aria-hidden")).toBe("true");
    expect(native?.tabIndex).toBe(-1);
    expect(screen.getAllByLabelText("Protocol")).toHaveLength(1);
    const trigger = screen.getByRole("combobox", { name: "Protocol" });
    expect(trigger.textContent).toBe("SSH");
  });

  it("shows the placeholder, or a translated one, when nothing is chosen", () => {
    const { rerender } = render(
      <Select aria-label="Auth">
        <option value="a">A</option>
      </Select>,
    );
    expect(screen.getByRole("combobox").textContent).toBe(
      "common.selectOption",
    );
    rerender(
      <Select aria-label="Auth" placeholder="Pick one">
        <option value="a">A</option>
      </Select>,
    );
    expect(screen.getByRole("combobox").textContent).toBe("Pick one");
  });

  it("reads options, groups and both change callbacks", () => {
    const onValueChange = vi.fn();
    const onChange = vi.fn();
    render(
      <Select
        aria-label="Kind"
        name="kind"
        value="a"
        onValueChange={onValueChange}
        onChange={onChange}
      >
        <optgroup label="Letters">
          <option value="a">A</option>
          <option value="b">B</option>
        </optgroup>
        <option value="c" disabled>
          C
        </option>
      </Select>,
    );
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByText("Letters")).toBeTruthy();
    expect(
      screen.getByRole("option", { name: "C" }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.click(screen.getByRole("option", { name: "B" }));
    expect(onValueChange).toHaveBeenCalledWith("b");
    expect(onChange.mock.calls[0][0].target).toEqual({
      value: "b",
      name: "kind",
    });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("takes an options list and keeps an empty value as a real choice", () => {
    const onValueChange = vi.fn();
    render(
      <Select
        aria-label="Shell"
        value=""
        onValueChange={onValueChange}
        options={[
          { value: "", label: "Default" },
          { value: "bash", label: "Bash" },
        ]}
      />,
    );
    expect(screen.getByRole("combobox").textContent).toBe("Default");
  });

  it("keeps its own value when uncontrolled", () => {
    render(
      <Select aria-label="Size" defaultValue="s">
        <option value="s">Small</option>
        <option value="l">Large</option>
      </Select>,
    );
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "Large" }));
    expect(screen.getByRole("combobox").textContent).toBe("Large");
  });

  it("drives onChange from the hidden native select", () => {
    const onChange = vi.fn();
    const { container } = render(
      <Select aria-label="Port" value="1" onChange={onChange}>
        <option value="1">One</option>
        <option value="2">Two</option>
      </Select>,
    );
    fireEvent.change(container.querySelector("select")!, {
      target: { value: "2" },
    });
    expect(onChange.mock.calls[0][0].target.value).toBe("2");
  });

  it("has no search box for a short list and focuses the chosen option", () => {
    render(
      <Select aria-label="Theme" defaultValue="b">
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>,
    );
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("option", { name: "B" }),
    );
  });

  it("searches a long list, without scrolling the page on open", () => {
    const focus = vi.spyOn(HTMLInputElement.prototype, "focus");
    const onValueChange = vi.fn();
    render(
      <Select
        aria-label="Host"
        value="h0"
        onValueChange={onValueChange}
        options={many}
      />,
    );
    fireEvent.click(screen.getByRole("combobox"));
    const search = screen.getByRole("searchbox");
    expect(document.activeElement).toBe(search);
    for (const [options] of focus.mock.calls) {
      expect(options).toEqual({ preventScroll: true });
    }
    focus.mockRestore();
    fireEvent.change(search, { target: { value: "host 1" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Host 1",
      "Host 10",
      "Host 11",
    ]);
    fireEvent.change(search, { target: { value: "dev" } });
    expect(screen.getAllByRole("option")).toHaveLength(6);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onValueChange).toHaveBeenCalledWith("h6");
  });

  it("says so when the search finds nothing", () => {
    render(<Select aria-label="Host" options={many} searchable />);
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("common.noResults")).toBeTruthy();
  });

  it("moves through options with the arrow keys and types to jump", () => {
    render(
      <Select aria-label="Fruit" defaultValue="apple" searchable={false}>
        <option value="apple">Apple</option>
        <option value="banana">Banana</option>
        <option value="cherry">Cherry</option>
      </Select>,
    );
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    const option = (name: string) => screen.getByRole("option", { name });
    expect(document.activeElement).toBe(option("Apple"));
    fireEvent.keyDown(option("Apple"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(option("Banana"));
    fireEvent.keyDown(option("Banana"), { key: "End" });
    expect(document.activeElement).toBe(option("Cherry"));
    fireEvent.keyDown(option("Cherry"), { key: "Home" });
    expect(document.activeElement).toBe(option("Apple"));
    fireEvent.keyDown(option("Apple"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(option("Apple"));
    fireEvent.keyDown(option("Apple"), { key: "c" });
    expect(document.activeElement).toBe(option("Cherry"));
  });

  it("shows a leading icon in the trigger", () => {
    render(
      <Select
        aria-label="Sort"
        value="a"
        icon={<svg data-testid="sort-icon" />}
        options={[{ value: "a", label: "Name" }]}
      />,
    );
    expect(screen.getByTestId("sort-icon")).toBeTruthy();
  });

  it("does not open while disabled", () => {
    render(
      <Select
        aria-label="Off"
        disabled
        options={[{ value: "a", label: "A" }]}
      />,
    );
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
