import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeferredSearchBox, SearchBox } from "@/components/search-box";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

describe("SearchBox", () => {
  it("uses the field color and keeps a gap between icon and text", () => {
    const { container } = render(<SearchBox value="" onChange={() => {}} />);
    const box = container.querySelector("[data-slot=search-box]")!;
    expect(box.className).toContain("bg-field");
    expect(box.className).toContain("rounded-control");
    expect(box.className).toContain("gap-2");
    expect(screen.getByRole("searchbox").getAttribute("placeholder")).toBe(
      "common.search",
    );
  });

  it("clears with the button and with Escape, and hides the button while empty", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SearchBox value="web" onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("common.clear"));
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));

    rerender(<SearchBox value="db" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    expect(onChange).toHaveBeenCalledTimes(2);

    rerender(<SearchBox value="" onChange={onChange} />);
    expect(screen.queryByLabelText("common.clear")).toBeNull();
  });

  it("lets Escape through when empty and runs onEnter", () => {
    const onKeyDown = vi.fn();
    const onEnter = vi.fn();
    render(
      <SearchBox
        value=""
        onChange={() => {}}
        onKeyDown={onKeyDown}
        onEnter={onEnter}
        label="Find hosts"
      />,
    );
    const input = screen.getByRole("searchbox", { name: "Find hosts" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onKeyDown).toHaveBeenCalledOnce();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it("hands out its input through inputRef and can be off", () => {
    const ref = { current: null as HTMLInputElement | null };
    render(<SearchBox value="x" onChange={() => {}} inputRef={ref} disabled />);
    expect(ref.current).toBe(screen.getByRole("searchbox"));
    expect(ref.current?.disabled).toBe(true);
    expect(screen.queryByLabelText("common.clear")).toBeNull();
  });
});

describe("DeferredSearchBox", () => {
  it("shows what is typed before the list takes it", () => {
    // The caller never sends the value back, like a list still catching up.
    const onChange = vi.fn();
    render(<DeferredSearchBox value="" onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>("searchbox");
    fireEvent.change(input, { target: { value: "web" } });
    expect(input.value).toBe("web");
    expect(onChange).toHaveBeenCalledWith("web");
  });
});
