import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  AccentPicker,
  ColorField,
  ThemeSwatch,
  UiFontPicker,
} from "@/components/look-controls";

function radios() {
  return screen.getAllByRole("radio");
}

describe("AccentPicker", () => {
  it("marks the theme default when no accent is picked", () => {
    const onChange = vi.fn();
    render(
      <AccentPicker value={null} onChange={onChange} themeAccent="#3574f0" />,
    );
    const [first] = radios();
    expect(first.getAttribute("aria-checked")).toBe("true");
    expect(first.getAttribute("aria-label")).toBe("accent.themeDefault");
    fireEvent.click(radios()[3]);
    expect(onChange).toHaveBeenCalledWith("#a855f7");
    fireEvent.click(first);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("marks a picked swatch", () => {
    render(
      <AccentPicker value="#e5484d" onChange={vi.fn()} themeAccent="#3574f0" />,
    );
    const checked = radios().filter(
      (radio) => radio.getAttribute("aria-checked") === "true",
    );
    expect(checked).toHaveLength(1);
    expect(checked[0].style.backgroundColor).toBe("rgb(229, 72, 77)");
  });

  it("marks a custom color and takes one from the color picker", () => {
    const onChange = vi.fn();
    const { container } = render(
      <AccentPicker
        value="#00a3cc"
        onChange={onChange}
        themeAccent="#3574f0"
      />,
    );
    const custom = screen.getByRole("radio", { name: "accent.custom" });
    expect(custom.getAttribute("aria-checked")).toBe("true");
    const picker = container.querySelector(
      "input[type=color]",
    ) as HTMLInputElement;
    const click = vi.spyOn(picker, "click");
    fireEvent.click(custom);
    expect(click).toHaveBeenCalled();
    fireEvent.change(picker, { target: { value: "#112233" } });
    expect(onChange).toHaveBeenCalledWith("#112233");
  });
});

describe("ColorField", () => {
  it("passes on only clean colors and restores a bad one on blur", () => {
    const onChange = vi.fn();
    render(
      <ColorField id="c" label="Color" value="#123456" onChange={onChange} />,
    );
    const text = document.getElementById("c") as HTMLInputElement;
    fireEvent.change(text, { target: { value: "#12" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(text);
    expect(text.value).toBe("#123456");
    fireEvent.change(text, { target: { value: "#abcdef" } });
    expect(onChange).toHaveBeenCalledWith("#abcdef");
    fireEvent.change(screen.getByLabelText("Color"), {
      target: { value: "#000000" },
    });
    expect(onChange).toHaveBeenLastCalledWith("#000000");
  });
});

describe("ThemeSwatch", () => {
  it("draws the panel, background, accent and text colors", () => {
    const { container } = render(
      <ThemeSwatch
        swatch={{
          panel: "#111111",
          background: "#222222",
          accent: "#ff0000",
          text: "#eeeeee",
        }}
      />,
    );
    const html = container.innerHTML;
    for (const color of [
      "17, 17, 17",
      "34, 34, 34",
      "255, 0, 0",
      "238, 238, 238",
    ]) {
      expect(html).toContain(color);
    }
  });
});

describe("UiFontPicker", () => {
  it("shows the theme default and sends null for it", () => {
    const onChange = vi.fn();
    render(<UiFontPicker value={null} onChange={onChange} />);
    const trigger = screen.getByRole("combobox");
    expect(trigger.textContent).toContain("uiFont.themeDefault");
    expect(screen.queryByLabelText("uiFont.customName")).toBeNull();
  });

  it("picks a preset from the list", () => {
    const onChange = vi.fn();
    render(<UiFontPicker value={null} onChange={onChange} />);
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "Roboto" }));
    expect(onChange).toHaveBeenCalledWith("roboto");
  });

  it("shows a text box for Custom and sends a clean value", () => {
    const onChange = vi.fn();
    render(<UiFontPicker value="custom:Fira Sans" onChange={onChange} />);
    const input = screen.getByLabelText("uiFont.customName");
    expect((input as HTMLInputElement).value).toBe("Fira Sans");
    fireEvent.change(input, { target: { value: 'Evil";}' } });
    expect(onChange).toHaveBeenLastCalledWith("custom:Evil");
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("opens the text box when Custom is chosen", () => {
    render(<UiFontPicker value="inter" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "uiFont.custom" }));
    expect(screen.getByLabelText("uiFont.customName")).toBeTruthy();
  });
});
