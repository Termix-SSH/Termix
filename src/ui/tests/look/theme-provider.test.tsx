import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { ThemeProvider } from "@/look/theme-provider";
import { useTheme } from "@/look/use-theme";
import { setAccent } from "@/theme/accent";
import { cacheLook, readCachedLook } from "@/theme/apply";
import { setUiFont } from "@/theme/ui-font";

let api: ReturnType<typeof useTheme> | null = null;
function Capture() {
  api = useTheme();
  return null;
}

function mount() {
  return render(
    <ThemeProvider defaultTheme="dark" storageKey="test-theme">
      <Capture />
    </ThemeProvider>,
  );
}

const classes = () => [...document.documentElement.classList];

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.className = "";
});

describe("ThemeProvider", () => {
  it("puts exactly one theme class on <html> and keeps the choice", () => {
    mount();
    expect(classes()).toEqual(["dark"]);
    act(() => api!.setTheme("light"));
    expect(classes()).toEqual(["light"]);
    expect(localStorage.getItem("test-theme")).toBe("light");
  });

  it("can show a theme without keeping it", () => {
    mount();
    act(() => api!.setTheme("light", false));
    expect(classes()).toEqual(["light"]);
    expect(localStorage.getItem("test-theme")).toBeNull();
  });

  it("previews a theme and goes back", () => {
    mount();
    act(() => api!.setThemePreview("light"));
    expect(classes()).toEqual(["light"]);
    expect(api!.theme).toBe("dark");
    act(() => api!.setThemePreview(null));
    expect(classes()).toEqual(["dark"]);
  });

  it("shows system for a saved theme that is not built in, without loading a sheet", () => {
    localStorage.setItem("test-theme", "paper");
    mount();
    expect(api!.theme).toBe("system");
    expect(classes()).toHaveLength(1);
    expect(["light", "dark"]).toContain(classes()[0]);
    expect(document.head.querySelector("link[rel=stylesheet]")).toBeNull();
  });

  it("keeps the last look until the server says which theme it is", () => {
    cacheLook({ base: "dark", density: "normal", tokens: {} });
    render(
      <ThemeProvider defaultTheme="light" storageKey="test-theme">
        <Capture />
      </ThemeProvider>,
    );
    expect(classes()).toEqual(["dark"]);
    expect(readCachedLook()?.base).toBe("dark");
    act(() => api!.setTheme("light"));
    expect(classes()).toEqual(["light"]);
  });

  it("keeps one class when moving between built-in themes", () => {
    mount();
    act(() => api!.setTheme("light"));
    act(() => api!.setTheme("dark"));
    expect(classes()).toEqual(["dark"]);
  });

  it("shows an old theme as its preset", () => {
    mount();
    act(() => api!.setTheme("high-contrast-light"));
    expect(classes()).toEqual(["light"]);
    expect(api!.theme).toBe("high-contrast-light");
    act(() => api!.setTheme("gruvbox"));
    expect(classes()).toEqual(["dark"]);
    expect(
      document.documentElement.style.getPropertyValue("--tmx-content"),
    ).toBe("#282828");
  });

  it("puts the picked accent over the theme", () => {
    mount();
    act(() => setAccent("#e5484d"));
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--tmx-accent")).toBe("#e5484d");
    expect(style.getPropertyValue("--tmx-focus")).toBe("#e5484d");
    expect(api!.accent).toBe("#e5484d");
    act(() => setAccent(null));
    expect(style.getPropertyValue("--tmx-accent")).toBe("");
  });

  it("puts the picked font over the theme and only changes font-ui", () => {
    mount();
    act(() => setUiFont("custom:Fira Sans"));
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--tmx-font-ui")).toMatch(/^"Fira Sans", /);
    expect(style.getPropertyValue("--tmx-font-mono")).toBe("");
    act(() => setUiFont(null));
    expect(style.getPropertyValue("--tmx-font-ui")).toBe("");
  });
});
