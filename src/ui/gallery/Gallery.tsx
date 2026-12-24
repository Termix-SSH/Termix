import * as React from "react";
import { ConnectionSection } from "./connection-samples";
import { Button } from "@/components/button";
import { Pane, StatusBar, StatusBarItem } from "@/components/pane";
import { Select } from "@/components/select";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { ThemeEditor } from "@/components/theme-editor";
import { useTheme } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  THEME_FORMAT,
  parseThemeFile,
  type ThemeFile,
} from "@/theme/theme-file";
import { DENSITIES, type Density } from "@/theme/tokens";
import stressFile from "@/theme/test-themes/stress.json";
import { forceDirection, type Direction } from "@/i18n/direction";
import { THEME_PRESETS } from "@/theme/presets";
import { LookSamples } from "./look-samples";
import {
  ButtonSection,
  DialogSection,
  FieldSection,
  FormSection,
  ListSection,
  MenuSection,
  Section,
  SidebarSection,
  StateSection,
  StatusSection,
  TableSection,
  TabsSection,
  type GalleryOpen,
} from "./component-sections";
import { ControlSection } from "./control-sections";
import { LayoutSections, type LayoutState } from "./layout-sections";
import { SplitSection } from "./split-samples";
import { BarSection } from "./bar-samples";

/**
 * Every part of the kit in each state, for people and for
 * scripts/check-borders.mjs. Dev only (/?gallery), never in a build.
 *
 * URL options: look=dark|light|stress|edited|<preset id>, density=compact|normal|roomy,
 * state=full|empty|loading|error (the layouts), open=menu|dialog|confirm|
 * select|tooltip|toast|side|edit, only=<section id>, dir=ltr|rtl.
 */

type Look = string;

const LOOKS: Look[] = [
  "dark",
  "light",
  "stress",
  "edited",
  ...THEME_PRESETS.map((preset) => preset.id),
];
const STATES: LayoutState[] = ["full", "empty", "loading", "error"];
const DIRECTIONS: Direction[] = ["ltr", "rtl"];
const OPENS: Exclude<GalleryOpen, null>[] = [
  "menu",
  "dialog",
  "confirm",
  "select",
  "tooltip",
  "toast",
  "side",
  "edit",
];

const SECTIONS = [
  { id: "buttons", title: "Buttons" },
  { id: "fields", title: "Fields" },
  { id: "controls", title: "Controls" },
  { id: "menus", title: "Menus" },
  { id: "dialogs", title: "Dialogs" },
  { id: "tabs", title: "Tabs and rows" },
  { id: "status", title: "Badges and meters" },
  { id: "table", title: "Table" },
  { id: "lists", title: "Trees and lists" },
  { id: "forms", title: "Form sections and sub page" },
  { id: "states", title: "States" },
  { id: "connection", title: "Connection screen" },
  { id: "split", title: "Split screen" },
  { id: "bar", title: "Layout preview and bottom bar" },
  { id: "sidebar", title: "Sidebar" },
  { id: "layout-full", title: "Layout: Full" },
  { id: "layout-table", title: "Layout: Table" },
  { id: "layout-table-phone", title: "Layout: Table, phone rows" },
  { id: "layout-list-detail", title: "Layout: List and detail" },
  { id: "layout-cards", title: "Layout: Cards" },
  { id: "layout-short-form", title: "Layout: Short form" },
  { id: "editor", title: "Themes, accent and editor" },
];

function pick<T extends string>(
  value: string | null,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function stressTheme(): ThemeFile {
  const parsed = parseThemeFile(stressFile);
  if (parsed.ok === false) throw new Error(`stress.json: ${parsed.error}`);
  return parsed.theme;
}

function useUrlOption<T extends string>(
  name: string,
  allowed: readonly T[],
  fallback: T,
) {
  const [value, setValue] = React.useState<T>(() =>
    pick(
      new URLSearchParams(window.location.search).get(name),
      allowed,
      fallback,
    ),
  );
  const update = React.useCallback(
    (next: T) => {
      setValue(next);
      const params = new URLSearchParams(window.location.search);
      params.set(name, next);
      window.history.replaceState(
        null,
        "",
        `?${params.toString().replace("gallery=", "gallery")}`,
      );
    },
    [name],
  );
  return [value, update] as const;
}

function OptionSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next as T)}
      aria-label={label}
      data-gallery={label.toLowerCase()}
      className="w-auto"
      options={options.map((option) => ({ value: option, label: option }))}
    />
  );
}

export default function Gallery() {
  const { setLookPreview } = useTheme();
  const isMobile = useIsMobile();
  const [look, setLook] = useUrlOption<Look>("look", LOOKS, "dark");
  const [density, setDensity] = useUrlOption<Density>(
    "density",
    DENSITIES,
    "normal",
  );
  const [state, setState] = useUrlOption<LayoutState>("state", STATES, "full");
  const [direction, setDirection] = useUrlOption<Direction>(
    "dir",
    DIRECTIONS,
    "ltr",
  );
  React.useLayoutEffect(() => {
    forceDirection(direction);
    return () => forceDirection(null);
  }, [direction]);
  const [open] = React.useState<GalleryOpen>(() => {
    const value = new URLSearchParams(window.location.search).get("open");
    return OPENS.find((option) => option === value) ?? null;
  });
  const [only] = React.useState(() =>
    new URLSearchParams(window.location.search).get("only"),
  );
  const [edited, setEdited] = React.useState<ThemeFile>(() => ({
    format: THEME_FORMAT,
    name: "My theme",
    base: "dark",
    tokens: {},
  }));
  const stress = React.useMemo(stressTheme, []);

  React.useLayoutEffect(() => {
    const file =
      look === "stress"
        ? stress
        : look === "edited"
          ? edited
          : (THEME_PRESETS.find((preset) => preset.id === look)?.theme ?? null);
    setLookPreview({
      theme: file
        ? { base: file.base, tokens: file.tokens }
        : { base: look === "light" ? "light" : "dark", tokens: {} },
      density,
    });
  }, [look, density, edited, stress, setLookPreview]);
  React.useEffect(() => () => setLookPreview(null), [setLookPreview]);

  React.useEffect(() => {
    document.title = "Termix gallery";
  }, []);

  const shows = (id: string) =>
    !only || only === id || (only === "layouts" && id.startsWith("layout-"));

  return (
    <TooltipProvider>
      <SurfaceScope kind="tab" className="fixed inset-0">
        <div data-gallery-root className="flex h-full min-h-0 flex-col">
          <Pane
            as="header"
            area="frame"
            className="flex h-tool-row shrink-0 items-center gap-2 overflow-x-auto px-2 scrollbar-none"
          >
            <span className="font-strong">Gallery</span>
            <OptionSelect
              label="Look"
              value={look}
              options={LOOKS}
              onChange={setLook}
            />
            <OptionSelect
              label="Density"
              value={density}
              options={DENSITIES}
              onChange={setDensity}
            />
            <OptionSelect
              label="State"
              value={state}
              options={STATES}
              onChange={setState}
            />
            <OptionSelect
              label="Direction"
              value={direction}
              options={DIRECTIONS}
              onChange={setDirection}
            />
            {!isMobile && (
              <Button variant="ghost" className="ms-auto" asChild>
                <a href="/">Back to the app</a>
              </Button>
            )}
          </Pane>
          <div className="flex min-h-0 flex-1">
            {!isMobile && (
              <Pane
                as="nav"
                area="frame"
                edge="top"
                className="flex w-sidebar shrink-0 flex-col overflow-y-auto py-1"
              >
                {SECTIONS.filter((section) => shows(section.id)).map(
                  (section) => (
                    <a
                      key={section.id}
                      href={`#${section.id}`}
                      className="flex h-row shrink-0 items-center px-3 text-fg hover:bg-hover"
                    >
                      {section.title}
                    </a>
                  ),
                )}
              </Pane>
            )}
            <Pane
              as="main"
              edge={isMobile ? "none" : "start"}
              className="relative flex min-w-0 flex-1 flex-col"
            >
              <Pane edge="top" className="min-h-0 flex-1 overflow-y-auto">
                <div className="flex flex-col">
                  {shows("buttons") && <ButtonSection />}
                  {shows("fields") && <FieldSection open={open} />}
                  {shows("controls") && <ControlSection open={open} />}
                  {shows("menus") && <MenuSection open={open} />}
                  {shows("dialogs") && <DialogSection open={open} />}
                  {shows("tabs") && <TabsSection />}
                  {shows("status") && <StatusSection />}
                  {shows("table") && <TableSection />}
                  {shows("lists") && <ListSection />}
                  {shows("forms") && <FormSection />}
                  {shows("states") && <StateSection />}
                  {shows("connection") && <ConnectionSection />}
                  {shows("split") && <SplitSection open={open} />}
                  {shows("bar") && <BarSection open={open} />}
                  {shows("sidebar") && <SidebarSection />}
                  {(!only || only.startsWith("layout")) && (
                    <LayoutSections state={state} open={open} />
                  )}
                  {shows("editor") && (
                    <Section id="editor" title="Themes, accent and editor">
                      <LookSamples />
                      <p className="text-fg-dim">
                        Changes show on the whole page at once while Look is
                        edited.
                      </p>
                      <ThemeEditor
                        value={edited}
                        live={false}
                        density={density}
                        onDensityChange={setDensity}
                        onChange={(next) => {
                          setEdited(next);
                          setLook("edited");
                        }}
                      />
                    </Section>
                  )}
                </div>
              </Pane>
            </Pane>
          </div>
          <StatusBar>
            <StatusBarItem>{look}</StatusBarItem>
            <StatusBarItem>{density}</StatusBarItem>
            <StatusBarItem className="ms-auto">dev only</StatusBarItem>
          </StatusBar>
        </div>
      </SurfaceScope>
    </TooltipProvider>
  );
}
