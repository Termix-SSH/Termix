import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const theme = vi.hoisted(() => ({ setLookPreview: vi.fn() }));

vi.mock("@/look/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => theme,
}));
vi.mock("@/components/select", () => ({
  Select: ({
    value,
    onValueChange,
    options,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      data-testid="select"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

import { ThemeEditor } from "@/components/theme-editor";
import {
  THEME_FORMAT,
  serializeThemeFile,
  type ThemeFile,
} from "@/theme/theme-file";

const EMPTY_THEME: ThemeFile = {
  format: THEME_FORMAT,
  name: "",
  base: "dark",
  tokens: {},
};

const onChange = vi.fn();

beforeEach(() => {
  onChange.mockReset();
  theme.setLookPreview.mockReset();
});
afterEach(() => vi.restoreAllMocks());

function lastTheme(): ThemeFile {
  return onChange.mock.calls.at(-1)![0] as ThemeFile;
}

describe("ThemeEditor", () => {
  it("previews the theme live and clears the preview on close", () => {
    const { unmount } = render(
      <ThemeEditor value={EMPTY_THEME} onChange={onChange} density="compact" />,
    );
    expect(theme.setLookPreview).toHaveBeenCalledWith({
      theme: { base: "dark", tokens: {} },
      density: "compact",
    });
    unmount();
    expect(theme.setLookPreview).toHaveBeenLastCalledWith(null);
  });

  it("does not preview when live is off", () => {
    render(
      <ThemeEditor value={EMPTY_THEME} onChange={onChange} live={false} />,
    );
    expect(theme.setLookPreview).not.toHaveBeenCalled();
  });

  it("changes the name, base and density", () => {
    const onDensityChange = vi.fn();
    render(
      <ThemeEditor
        value={EMPTY_THEME}
        onChange={onChange}
        onDensityChange={onDensityChange}
      />,
    );
    fireEvent.change(screen.getByLabelText("themeEditor.name"), {
      target: { value: "Night" },
    });
    expect(lastTheme().name).toBe("Night");
    fireEvent.click(screen.getByRole("radio", { name: "looks.theme.light" }));
    expect(lastTheme().base).toBe("light");
    fireEvent.change(screen.getByTestId("select"), {
      target: { value: "compact" },
    });
    expect(onDensityChange).toHaveBeenCalledWith("compact");
  });

  it("groups tokens by area and filters them with the search", () => {
    render(<ThemeEditor value={EMPTY_THEME} onChange={onChange} />);
    for (const group of ["colors", "lines", "corners", "spacing", "sizes"]) {
      expect(screen.getByText(`themeEditor.groups.${group}`)).toBeTruthy();
    }
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "radius" } });
    expect(document.getElementById("token-radius-card")).toBeTruthy();
    expect(document.getElementById("token-content")).toBeNull();
    expect(screen.queryByText("themeEditor.groups.colors")).toBeNull();
    fireEvent.change(search, { target: { value: "nothing like this" } });
    expect(screen.getByText("themeEditor.noMatch")).toBeTruthy();
  });

  it("sets a length token on Enter and drops it again at the default", () => {
    render(<ThemeEditor value={EMPTY_THEME} onChange={onChange} />);
    const input = document.getElementById(
      "token-radius-control",
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "8" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(lastTheme().tokens).toEqual({ "radius-control": 8 });
    fireEvent.change(input, { target: { value: "6" } });
    fireEvent.blur(input);
    expect(lastTheme().tokens).toEqual({});
    onChange.mockReset();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe("6");
  });

  it("ignores a bad value and keeps fonts until the field loses focus", () => {
    render(<ThemeEditor value={EMPTY_THEME} onChange={onChange} />);
    const text = document.getElementById("token-content") as HTMLInputElement;
    fireEvent.change(text, { target: { value: "not a color" } });
    expect(onChange).not.toHaveBeenCalled();

    const font = document.getElementById("token-font-ui") as HTMLInputElement;
    fireEvent.change(font, { target: { value: "Inter, sans-serif" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(font);
    expect(lastTheme().tokens["font-ui"]).toBe('"Inter", sans-serif');
  });

  it("picks a color, resets one token and resets all", () => {
    const value: ThemeFile = { ...EMPTY_THEME, tokens: { accent: "#ff0000" } };
    render(<ThemeEditor value={value} onChange={onChange} />);
    expect(screen.getByText("themeEditor.changedCount")).toBeTruthy();
    fireEvent.change(
      screen.getByLabelText("content", { selector: "input[type=color]" }),
      { target: { value: "#000000" } },
    );
    expect(lastTheme().tokens).toEqual({
      accent: "#ff0000",
      content: "#000000",
    });
    const resets = screen.getAllByRole("button", {
      name: "themeEditor.resetToken",
    });
    const enabled = resets.filter((b) => !(b as HTMLButtonElement).disabled);
    expect(enabled).toHaveLength(1);
    fireEvent.click(enabled[0]);
    expect(lastTheme().tokens).toEqual({});
    fireEvent.click(
      screen.getByRole("button", { name: "themeEditor.resetAll" }),
    );
    expect(lastTheme().tokens).toEqual({});
  });

  it("warns about text that is hard to read", () => {
    const value: ThemeFile = { ...EMPTY_THEME, tokens: { fg: "#1e1f22" } };
    render(<ThemeEditor value={value} onChange={onChange} />);
    expect(screen.getByText("themeEditor.lowContrastCount")).toBeTruthy();
    expect(
      screen.getAllByText(/themeEditor\.lowContrast$/).length,
    ).toBeGreaterThan(0);
  });

  it("draws a preview of the main parts", () => {
    render(<ThemeEditor value={EMPTY_THEME} onChange={onChange} />);
    expect(screen.getByText("themeEditor.preview")).toBeTruthy();
    expect(screen.getByText("themeEditor.sample.main")).toBeTruthy();
    expect(screen.getByText("themeEditor.sample.selected")).toBeTruthy();
  });

  it("imports a theme file and shows import errors", async () => {
    const { container } = render(
      <ThemeEditor value={EMPTY_THEME} onChange={onChange} />,
    );
    const file = container.querySelector(
      "input[type=file]",
    ) as HTMLInputElement;
    const good = serializeThemeFile({
      ...EMPTY_THEME,
      name: "Imported",
      tokens: { accent: "#00ff00" },
    });
    fireEvent.change(file, {
      target: { files: [new File([good], "t.json")] },
    });
    await waitFor(() => expect(lastTheme().name).toBe("Imported"));

    const dropped = JSON.stringify({
      ...JSON.parse(good),
      tokens: { accent: "#00ff00", nope: 1 },
    });
    fireEvent.change(file, {
      target: { files: [new File([dropped], "t.json")] },
    });
    expect(await screen.findByText("themeEditor.importDropped")).toBeTruthy();

    onChange.mockReset();
    fireEvent.change(file, {
      target: { files: [new File(["{not json"], "t.json")] },
    });
    expect(
      await screen.findByText("themeEditor.importError.not-json"),
    ).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("exports the theme as a json file", () => {
    const create = vi.fn(() => "blob:x");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("My-theme.json");
      });
    render(
      <ThemeEditor
        value={{ ...EMPTY_THEME, name: "My theme" }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "themeEditor.export" }));
    expect(create).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });
});
