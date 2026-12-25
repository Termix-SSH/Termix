import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ThemeFile } from "@/theme/theme-file";

const m = vi.hoisted(() => ({
  response: null as Record<string, unknown> | null,
  chooseOwn: vi.fn(async (_body: unknown) => {}),
  addServer: vi.fn(async (_id: string, _theme: unknown) => {}),
  removeServer: vi.fn(async (_id: string) => {}),
  chooseTheme: vi.fn(),
  chooseAccent: vi.fn(),
  chooseUiFont: vi.fn(),
  accent: null as string | null,
  confirm: vi.fn(async () => true),
  current: "dark",
  isAdmin: true,
  toast: { success: vi.fn(), error: vi.fn() },
  fromUrl: vi.fn(),
}));

vi.mock("@/api/look-api", () => ({ fetchThemeFromUrl: m.fromUrl }));

vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/look/theme-choice", () => ({
  useLookState: () => ({ loaded: true, response: m.response }),
  chooseOwnLook: m.chooseOwn,
  addServerTheme: m.addServer,
  removeServerTheme: m.removeServer,
  chooseDefaultTheme: vi.fn(async () => {}),
}));
vi.mock("@/look/theme-registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/look/theme-registry")>();
  return {
    ...real,
    useThemes: () => [
      {
        id: "dark",
        label: "looks.theme.dark",
        builtin: true,
        mode: "dark",
        tokens: {},
      },
      {
        id: "light",
        label: "looks.theme.light",
        builtin: true,
        mode: "light",
        tokens: { accent: "#123456" },
      },
      ...(m.response?.own
        ? [
            {
              id: "own",
              label: "Mine",
              builtin: false,
              mode: "dark",
              tokens: {},
            },
          ]
        : []),
    ],
    effectiveThemeId: (id: string) => id,
  };
});
vi.mock("@/look/use-look-theme", () => ({
  useChooseTheme: () => m.chooseTheme,
  chooseAccent: m.chooseAccent,
  chooseUiFont: m.chooseUiFont,
}));
vi.mock("@/components/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ theme: m.current, accent: m.accent }),
}));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: (p: {
    open: boolean;
    title: string;
    footer: ReactNode;
    children: ReactNode;
  }) =>
    p.open ? (
      <section aria-label={p.title}>
        {p.children}
        {p.footer}
      </section>
    ) : null,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/components/select", () => ({
  Select: (p: {
    value: string;
    onValueChange: (v: string) => void;
    options: { value: string; label: string; group?: string }[];
    "aria-label": string;
  }) => (
    <select
      aria-label={p["aria-label"]}
      value={p.value}
      onChange={(e) => p.onValueChange(e.target.value)}
    >
      {p.options.map((o) => (
        <option key={o.value} value={o.value} data-group={o.group}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/settings/context", () => ({
  useSettings: () => ({ isAdmin: m.isAdmin }),
}));
vi.mock("@/components/theme-editor", () => ({
  ThemeEditor: (p: {
    value: ThemeFile;
    onChange: (next: ThemeFile) => void;
    onDensityChange: (d: string) => void;
  }) => (
    <div>
      <span>editing {p.value.name}</span>
      <button onClick={() => p.onChange({ ...p.value, name: "" })}>
        clear name
      </button>
      <button onClick={() => p.onDensityChange("roomy")}>roomy</button>
    </div>
  ),
}));
vi.mock("@/components/panel-layout", () => ({
  ToolbarSelect: (p: {
    label: string;
    options: { value: string; label: string }[];
    value: string;
    onChange: (v: string) => void;
  }) => (
    <select
      aria-label={p.label}
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    >
      {p.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/components/list", () => ({
  ListRow: (p: {
    title: string;
    onSelect?: () => void;
    menu?: { id: string; label: string; onSelect: () => void }[];
    end?: ReactNode;
  }) => (
    <div>
      <button aria-label={`row ${p.title}`} onClick={p.onSelect}>
        {p.title}
      </button>
      {p.menu?.map((a) => (
        <button key={a.id} onClick={a.onSelect}>
          {a.label}
        </button>
      ))}
    </div>
  ),
}));

import {
  ServerThemeSettings,
  ThemeSettings,
} from "@/settings/you/ThemeSettings";
import { copyTheme } from "@/settings/you/theme-copy";
import { serverThemeId } from "@/settings/you/theme-copy";

const OWN: ThemeFile = {
  format: 1,
  name: "Mine",
  base: "dark",
  tokens: { accent: "#ff0000" },
} as ThemeFile;

beforeEach(() => {
  m.response = { density: "normal", own: null, defaults: { theme: null } };
  m.current = "dark";
  m.isAdmin = true;
  m.chooseOwn.mockReset().mockResolvedValue(undefined);
  m.addServer.mockReset().mockResolvedValue(undefined);
  m.removeServer.mockReset().mockResolvedValue(undefined);
  m.chooseTheme.mockReset();
  m.chooseAccent.mockReset();
  m.chooseUiFont.mockReset();
  m.accent = null;
  m.confirm.mockReset().mockResolvedValue(true);
  m.toast.success.mockReset();
  m.toast.error.mockReset();
});

describe("theme helpers", () => {
  it("makes server ids and copies", () => {
    expect(serverThemeId("My Theme!")).toBe("server-my-theme");
    expect(serverThemeId("!!!")).toBe("server-theme");
    const copy = copyTheme(
      {
        id: "light",
        label: "x",
        builtin: true,
        mode: "light",
        tokens: { accent: "#123456" },
      } as never,
      "Copy",
    );
    expect(copy).toMatchObject({
      name: "Copy",
      base: "light",
      tokens: { accent: "#123456" },
    });
  });
});

describe("ThemeSettings", () => {
  it("picks a theme and a density", async () => {
    render(<ThemeSettings />);
    fireEvent.change(screen.getByLabelText("settings.look.theme"), {
      target: { value: "light" },
    });
    expect(m.chooseTheme).toHaveBeenCalledWith("light");
    fireEvent.change(screen.getByLabelText("themeEditor.density"), {
      target: { value: "compact" },
    });
    expect(m.chooseOwn).toHaveBeenCalledWith({ density: "compact" });
  });

  it("says when saving the density fails", async () => {
    m.chooseOwn.mockRejectedValue(new Error("x"));
    render(<ThemeSettings />);
    fireEvent.change(screen.getByLabelText("themeEditor.density"), {
      target: { value: "roomy" },
    });
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
  });

  it("lists System, the built in themes and groups them", () => {
    render(<ThemeSettings />);
    const select = screen.getByLabelText("settings.look.theme");
    const options = Array.from(select.querySelectorAll("option"));
    expect(options.map((o) => o.value)).toEqual(["system", "dark", "light"]);
    expect(options.map((o) => o.dataset.group)).toEqual([
      undefined,
      "settings.look.groupDark",
      "settings.look.groupLight",
    ]);
  });

  it("makes a theme from the shown one, needs a name, then saves it", async () => {
    m.current = "light";
    render(<ThemeSettings />);
    fireEvent.click(screen.getByText("settings.look.makeOwn"));
    expect(screen.getByText(/^editing/)).toBeTruthy();
    expect(screen.getByLabelText("themeEditor.title")).toBeTruthy();

    fireEvent.click(screen.getByText("roomy"));
    fireEvent.click(screen.getByText("settings.look.saveOwn"));
    await waitFor(() => expect(m.chooseOwn).toHaveBeenCalledTimes(2));
    expect(m.chooseOwn.mock.calls[0][0]).toMatchObject({
      theme: { base: "light", tokens: { accent: "#123456" } },
    });
    expect(m.chooseOwn.mock.calls[1][0]).toEqual({ density: "roomy" });
    expect(m.chooseTheme).toHaveBeenCalledWith("own");
    expect(m.confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(/^editing/)).toBeNull());

    fireEvent.click(screen.getByText("settings.look.makeOwn"));
    fireEvent.click(screen.getByText("clear name"));
    fireEvent.click(screen.getByText("settings.look.saveOwn"));
    expect(m.toast.error).toHaveBeenCalled();
    fireEvent.click(screen.getByText("common.cancel"));
    expect(screen.queryByText(/^editing/)).toBeNull();
  });

  it("asks before a new theme replaces the own one", async () => {
    m.response = { density: "normal", own: OWN, defaults: { theme: null } };
    m.confirm.mockResolvedValue(false);
    render(<ThemeSettings />);
    fireEvent.click(screen.getByText("settings.look.makeOwn"));
    fireEvent.click(screen.getByText("settings.look.saveOwn"));
    await waitFor(() => expect(m.confirm).toHaveBeenCalled());
    expect(m.chooseOwn).not.toHaveBeenCalled();
    m.confirm.mockResolvedValue(true);
    fireEvent.click(screen.getByText("settings.look.saveOwn"));
    await waitFor(() => expect(m.chooseOwn).toHaveBeenCalled());
  });

  it("edits the own theme when it is shown", () => {
    m.response = { density: "normal", own: OWN, defaults: { theme: null } };
    m.current = "own";
    render(<ThemeSettings />);
    fireEvent.click(screen.getByText("settings.look.editOwn"));
    expect(screen.getByText("editing Mine")).toBeTruthy();
  });

  it("picks an accent color", () => {
    render(<ThemeSettings />);
    fireEvent.click(screen.getAllByRole("radio", { name: "accent.swatch" })[1]);
    expect(m.chooseAccent).toHaveBeenCalledWith("#6d5bd0");
  });

  it("has the interface font setting", () => {
    render(<ThemeSettings />);
    fireEvent.change(screen.getByLabelText("uiFont.label"), {
      target: { value: "inter" },
    });
    expect(m.chooseUiFont).toHaveBeenCalledWith("inter");
  });

  it("imports a theme file and shows a bad file", async () => {
    const { container } = render(<ThemeSettings />);
    const input = container.querySelector(
      "input[type=file]",
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["nope"], "t.json")] },
    });
    expect(
      (await screen.findAllByText("themeEditor.importError.not-json")).length,
    ).toBeGreaterThan(0);

    const good = JSON.stringify({
      format: 1,
      name: "Imported",
      base: "light",
      tokens: {},
    });
    fireEvent.change(input, {
      target: { files: [new File([good], "t.json")] },
    });
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.chooseOwn).toHaveBeenCalledWith({
      theme: expect.objectContaining({ name: "Imported" }),
    });
  });

  it("edits, shares and deletes the own theme", async () => {
    m.response = { density: "compact", own: OWN, defaults: { theme: null } };
    m.current = "own";
    render(<ThemeSettings />);
    fireEvent.click(screen.getByLabelText("row Mine"));
    expect(m.chooseTheme).toHaveBeenCalledWith("own");

    fireEvent.click(screen.getByText("settings.look.share"));
    await waitFor(() =>
      expect(m.addServer).toHaveBeenCalledWith("server-mine", OWN),
    );
    expect(m.toast.success).toHaveBeenCalled();

    m.addServer.mockRejectedValue(new Error("x"));
    fireEvent.click(screen.getByText("settings.look.share"));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());

    fireEvent.click(screen.getByText("common.delete"));
    await waitFor(() =>
      expect(m.chooseOwn).toHaveBeenCalledWith({ theme: null }),
    );
    expect(m.chooseTheme).toHaveBeenCalledWith("system");

    fireEvent.click(screen.getByText("settings.look.edit"));
    expect(screen.getByText("editing Mine")).toBeTruthy();
  });

  it("hides sharing from non admins and keeps the own theme when delete is cancelled", async () => {
    m.response = { density: "normal", own: OWN, defaults: { theme: null } };
    m.isAdmin = false;
    m.confirm.mockResolvedValue(false);
    render(<ThemeSettings />);
    expect(screen.queryByText("settings.look.share")).toBeNull();
    fireEvent.click(screen.getByText("common.delete"));
    await waitFor(() => expect(m.confirm).toHaveBeenCalled());
    expect(m.chooseOwn).not.toHaveBeenCalled();
  });
});

describe("ServerThemeSettings shared list", () => {
  it("removes a shared theme after asking", async () => {
    m.response = {
      defaults: { theme: null },
      themes: [{ id: "server-a", theme: { name: "A", base: "dark" } }],
    };
    render(<ServerThemeSettings />);
    fireEvent.click(screen.getByText("common.delete"));
    await waitFor(() =>
      expect(m.removeServer).toHaveBeenCalledWith("server-a"),
    );

    m.removeServer.mockRejectedValue(new Error("x"));
    fireEvent.click(screen.getByText("common.delete"));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());

    m.confirm.mockResolvedValue(false);
    m.removeServer.mockClear();
    fireEvent.click(screen.getByText("common.delete"));
    await waitFor(() => expect(m.confirm).toHaveBeenCalledTimes(3));
    expect(m.removeServer).not.toHaveBeenCalled();
  });

  it("shows nothing before the look loads and says when none are shared", () => {
    m.response = null;
    const { container, rerender } = render(<ServerThemeSettings />);
    expect(container.textContent).toBe("");
    m.response = { defaults: { theme: null } };
    rerender(<ServerThemeSettings />);
    expect(screen.getByText("settings.look.noServerThemes")).toBeTruthy();
  });
});

describe("Import from URL", () => {
  const open = () => {
    fireEvent.click(
      screen.getByRole("button", { name: "themeEditor.importUrl" }),
    );
    const field = screen.getByLabelText("themeEditor.importUrlLabel");
    fireEvent.change(field, {
      target: { value: " https://example.com/t.json " },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "themeEditor.importUrlGo" }),
    );
    return field;
  };

  beforeEach(() => {
    m.response = null;
    m.chooseOwn.mockClear();
    m.fromUrl.mockReset();
  });

  it("saves the fetched theme as the own theme", async () => {
    m.fromUrl.mockResolvedValue({
      format: 1,
      name: "Far",
      base: "light",
      tokens: { accent: "#ff0000", bad: "url(x)" },
    });
    render(<ThemeSettings />);
    open();
    await waitFor(() =>
      expect(m.chooseOwn).toHaveBeenCalledWith({
        theme: {
          format: 1,
          name: "Far",
          base: "light",
          tokens: { accent: "#ff0000" },
        },
      }),
    );
    expect(m.fromUrl).toHaveBeenCalledWith("https://example.com/t.json");
    await waitFor(() =>
      expect(screen.queryByLabelText("themeEditor.importUrlLabel")).toBeNull(),
    );
  });

  it("shows why it failed and keeps the field", async () => {
    m.fromUrl.mockRejectedValueOnce({
      response: { data: { error: "too-big" } },
    });
    m.fromUrl.mockRejectedValueOnce(new Error("offline"));
    m.fromUrl.mockResolvedValueOnce({ format: 9 });
    render(<ThemeSettings />);
    open();
    expect(
      await screen.findByText("themeEditor.importError.too-big"),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "themeEditor.importUrlGo" }),
    );
    expect(
      await screen.findByText("themeEditor.importError.fetch-failed"),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "themeEditor.importUrlGo" }),
    );
    expect(
      await screen.findByText("themeEditor.importError.newer-format"),
    ).toBeTruthy();
    expect(m.chooseOwn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    expect(screen.queryByLabelText("themeEditor.importUrlLabel")).toBeNull();
  });
});
