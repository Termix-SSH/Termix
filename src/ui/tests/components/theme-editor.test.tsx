import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const theme = vi.hoisted(() => ({ setLookPreview: vi.fn() }));

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => theme,
}));
vi.mock("@/components/select", () => {
  const Select = ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    children: React.ReactNode;
  }) => (
    <select
      data-testid="select"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {children}
    </select>
  );
  const Pass = ({ children }: { children?: React.ReactNode }) => (
    <>{children}</>
  );
  const SelectItem = ({
    value,
    children,
  }: {
    value: string;
    children: React.ReactNode;
  }) => <option value={value}>{children}</option>;
  return {
    Select,
    SelectContent: Pass,
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectItem,
  };
});

import { EMPTY_THEME, ThemeEditor } from "@/components/theme-editor";
import { serializeThemeFile, type ThemeFile } from "@/theme/theme-file";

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
    const [base, density] = screen.getAllByTestId("select");
    fireEvent.change(base, { target: { value: "light" } });
    expect(lastTheme().base).toBe("light");
    fireEvent.change(density, { target: { value: "compact" } });
    expect(onDensityChange).toHaveBeenCalledWith("compact");
  });

  it("sets a length token and drops it again at the default", () => {
    render(<ThemeEditor value={EMPTY_THEME} onChange={onChange} />);
    const input = screen.getByLabelText("radius-control");
    fireEvent.change(input, { target: { value: "8" } });
    expect(lastTheme().tokens).toEqual({ "radius-control": 8 });
    fireEvent.change(input, { target: { value: "6" } });
    expect(lastTheme().tokens).toEqual({});
    fireEvent.change(input, { target: { value: "" } });
    expect(lastTheme().tokens).toEqual({});
  });

  it("ignores a bad value and keeps fonts until the field loses focus", () => {
    render(<ThemeEditor value={EMPTY_THEME} onChange={onChange} />);
    const text = document.getElementById("token-content") as HTMLInputElement;
    fireEvent.change(text, { target: { value: "not a color" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(text.value).toBe("#1e1f22");

    const font = document.getElementById("token-font-ui") as HTMLInputElement;
    fireEvent.change(font, { target: { value: "Inter, sans-serif" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(font);
    expect(lastTheme().tokens["font-ui"]).toBe('"Inter", sans-serif');
  });

  it("picks a color, resets one token and resets all", () => {
    const value: ThemeFile = { ...EMPTY_THEME, tokens: { accent: "#ff0000" } };
    render(<ThemeEditor value={value} onChange={onChange} />);
    fireEvent.change(
      screen.getByLabelText("content", { selector: "input[type=color]" }),
      {
        target: { value: "#000000" },
      },
    );
    expect(lastTheme().tokens).toEqual({
      accent: "#ff0000",
      content: "#000000",
    });
    fireEvent.click(screen.getByRole("button", { name: "themeEditor.reset" }));
    expect(lastTheme().tokens).toEqual({});
    fireEvent.click(
      screen.getByRole("button", { name: "themeEditor.resetAll" }),
    );
    expect(lastTheme().tokens).toEqual({});
  });

  it("warns about text that is hard to read and saves", () => {
    const onSave = vi.fn();
    const value: ThemeFile = {
      ...EMPTY_THEME,
      tokens: { fg: "#1e1f22" },
    };
    render(<ThemeEditor value={value} onChange={onChange} onSave={onSave} />);
    expect(
      screen.getAllByText("themeEditor.lowContrast").length,
    ).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(onSave).toHaveBeenCalledWith(value);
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
