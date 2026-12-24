import "@/i18n/parts/look-settings";
import "@/i18n/parts/theme-editor";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { ListRow } from "@/components/list";
import {
  AccentPicker,
  ThemeSwatch,
  UiFontPicker,
} from "@/components/look-controls";
import { ToolbarSelect } from "@/components/panel-layout";
import { Select, type SelectOption } from "@/components/select";
import { ThemeEditor } from "@/components/theme-editor";
import { Input } from "@/components/input";
import { InlineView, useConfirm } from "@/components/surface/surface-scope";
import {
  DeviceDesktopIcon,
  LinkIcon,
  PaintbrushIcon,
  PencilIcon,
  PeopleIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/icons";
import { useTheme } from "@/components/theme-provider";
import { useUiFont } from "@/theme/ui-font";
import {
  addServerTheme,
  chooseDefaultTheme,
  chooseOwnLook,
  removeServerTheme,
  useLookState,
} from "@/look/theme-choice";
import {
  COMMUNITY_THEME,
  OWN_THEME,
  SYSTEM_THEME,
  effectiveThemeId,
  resolveTheme,
  themeLabel,
  useThemes,
  type ThemeDef,
} from "@/look/theme-registry";
import {
  chooseAccent,
  chooseUiFont,
  useChooseTheme,
} from "@/look/use-look-theme";
import {
  THEME_FORMAT,
  parseThemeFile,
  type ThemeFile,
} from "@/theme/theme-file";
import { TOKENS_BY_NAME, type Density } from "@/theme/tokens";
import { fetchThemeFromUrl } from "@/api/look-api";
import { SettingRow } from "../parts";
import { useSettings } from "../context";

const IMPORT_ERRORS = [
  "too-big",
  "not-json",
  "not-object",
  "bad-format",
  "newer-format",
  "bad-url",
];

/** server-<slug> from a theme name, as the server wants it. */
export function serverThemeId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `server-${slug || "theme"}`;
}

/** A new own theme that starts as a copy of another. */
export function copyTheme(source: ThemeDef, name: string): ThemeFile {
  return {
    format: THEME_FORMAT,
    name,
    base: source.mode,
    tokens: { ...source.tokens },
  };
}

/** The theme's own accent, for the default accent swatch. */
function themeAccent(theme: ThemeDef): string {
  const own = theme.tokens.accent;
  if (typeof own === "string") return own.slice(0, 7);
  return String(TOKENS_BY_NAME.get("accent")![theme.mode]);
}

/** Built in, yours, then shared, each with its colors. */
function useThemeOptions(themes: ThemeDef[]): SelectOption[] {
  const { t } = useTranslation();
  const group = (theme: ThemeDef) =>
    theme.builtin
      ? t("settings.look.groupBuiltIn")
      : theme.id === OWN_THEME
        ? t("settings.look.groupYours")
        : theme.id === COMMUNITY_THEME
          ? t("settings.look.groupCommunity")
          : t("settings.look.groupShared");
  return [
    {
      value: SYSTEM_THEME,
      label: t("settings.look.system"),
      group: t("settings.look.groupBuiltIn"),
      icon: <DeviceDesktopIcon />,
    },
    ...themes.map((theme) => ({
      value: theme.id,
      label: themeLabel(theme, t),
      group: group(theme),
      icon: <ThemeSwatch swatch={theme.swatch} />,
    })),
  ];
}

/**
 * Which theme you see, its accent color, and your own theme: made from the
 * theme you see, edited token by token in a sub page, or imported.
 */
export function ThemeSettings() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { isAdmin } = useSettings();
  const look = useLookState().response;
  const themes = useThemes();
  const { theme: current, accent } = useTheme();
  const uiFont = useUiFont();
  const chooseTheme = useChooseTheme();
  const [draft, setDraft] = React.useState<ThemeFile | null>(null);
  const [density, setDensity] = React.useState<Density>(
    look?.density ?? "normal",
  );
  const [importError, setImportError] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  /** The address being typed, or null while that field is closed. */
  const [url, setUrl] = React.useState<string | null>(null);
  const [fetching, setFetching] = React.useState(false);
  const own = look?.own ?? null;
  const shown = effectiveThemeId(current);
  const options = useThemeOptions(themes);
  const shownTheme =
    themes.find((theme) => theme.id === shown) ?? resolveTheme(shown, look);

  React.useEffect(() => {
    if (look?.density) setDensity(look.density);
  }, [look?.density]);

  const saveOwn = async (theme: ThemeFile | null) => {
    try {
      await chooseOwnLook({ theme });
      if (theme) chooseTheme(OWN_THEME);
      else if (shown === OWN_THEME) chooseTheme(SYSTEM_THEME);
      return true;
    } catch {
      toast.error(t("settings.saveFailed"));
      return false;
    }
  };

  const saveDensity = (next: Density) => {
    setDensity(next);
    void chooseOwnLook({ density: next }).catch(() =>
      toast.error(t("settings.saveFailed")),
    );
  };

  const startEditing = () => {
    if (shown === OWN_THEME && own) {
      setDraft(own);
      return;
    }
    setDraft(
      copyTheme(
        shownTheme,
        t("settings.look.copyName", {
          name: themeLabel(shownTheme, t),
          interpolation: { escapeValue: false },
        }),
      ),
    );
  };

  const importFile = async (file: File) => {
    const parsed = parseThemeFile(await file.text());
    if (parsed.ok === false) {
      setImportError(t(`themeEditor.importError.${parsed.error}`));
      return;
    }
    await takeImport(parsed.theme);
  };

  const takeImport = async (theme: ThemeFile) => {
    setImportError(null);
    if (!(await saveOwn(theme))) return false;
    toast.success(t("settings.look.imported", { name: theme.name }));
    return true;
  };

  const importUrl = async () => {
    const address = url?.trim();
    if (!address || fetching) return;
    setImportError(null);
    setFetching(true);
    try {
      const fetched = await fetchThemeFromUrl(address);
      // The same reader as a file, whatever the server sent.
      const parsed = parseThemeFile(fetched);
      if (parsed.ok === false) {
        setImportError(t(`themeEditor.importError.${parsed.error}`));
      } else if (await takeImport(parsed.theme)) {
        setUrl(null);
      }
    } catch (error) {
      const code = (error as { response?: { data?: { error?: string } } })
        .response?.data?.error;
      // Anything else, like a rate limit, reads as not reachable.
      const known =
        code && IMPORT_ERRORS.includes(code) ? code : "fetch-failed";
      setImportError(t(`themeEditor.importError.${known}`));
    } finally {
      setFetching(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: t("settings.look.deleteOwnConfirm", { name: own?.name ?? "" }),
      confirmLabel: t("common.delete"),
    });
    if (ok) await saveOwn(null);
  };

  const share = async () => {
    if (!own) return;
    try {
      await addServerTheme(serverThemeId(own.name), own);
      toast.success(t("settings.look.shared", { name: own.name }));
    } catch {
      toast.error(t("settings.saveFailed"));
    }
  };

  const saveDraft = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      toast.error(t("settings.look.nameNeeded"));
      return;
    }
    // One own theme: saving a new one over it asks first.
    if (own && draft !== own && shown !== OWN_THEME) {
      const ok = await confirm({
        title: t("settings.look.replaceOwnConfirm", { name: own.name }),
        confirmLabel: t("settings.look.replace"),
      });
      if (!ok) return;
    }
    const saved = await saveOwn(draft);
    if (saved && density !== (look?.density ?? "normal")) saveDensity(density);
    if (saved) setDraft(null);
  };

  return (
    <>
      <SettingRow
        id="look.theme"
        label={t("settings.look.theme")}
        hint={t("settings.look.themeHint")}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={
              options.some((o) => o.value === shown) ? shown : SYSTEM_THEME
            }
            onValueChange={chooseTheme}
            aria-label={t("settings.look.theme")}
            options={options}
            className="w-auto min-w-form-label flex-1"
          />
          <Button onClick={startEditing}>
            <PaintbrushIcon />
            {shown === OWN_THEME && own
              ? t("settings.look.editOwn")
              : t("settings.look.makeOwn")}
          </Button>
        </div>
      </SettingRow>
      <SettingRow
        id="look.accent"
        label={t("accent.label")}
        hint={t("accent.hint")}
      >
        <AccentPicker
          value={accent}
          onChange={chooseAccent}
          themeAccent={themeAccent(shownTheme)}
        />
      </SettingRow>
      <SettingRow
        id="look.uiFont"
        label={t("uiFont.label")}
        hint={t("uiFont.hint")}
      >
        <UiFontPicker value={uiFont} onChange={chooseUiFont} />
      </SettingRow>
      <SettingRow
        id="look.ownTheme"
        label={t("settings.look.ownTheme")}
        hint={own ? undefined : t("settings.look.ownThemeHint")}
        error={importError}
      >
        {own ? (
          <ListRow
            boxed
            icon={<PaintbrushIcon />}
            title={own.name}
            detail={t(`looks.theme.${own.base}`)}
            selected={shown === OWN_THEME}
            onSelect={() => chooseTheme(OWN_THEME)}
            menu={[
              {
                id: "edit",
                label: t("settings.look.edit"),
                icon: <PencilIcon />,
                onSelect: () => setDraft(own),
              },
              {
                id: "import",
                label: t("themeEditor.import"),
                icon: <UploadIcon />,
                onSelect: () => fileRef.current?.click(),
              },
              {
                id: "import-url",
                label: t("themeEditor.importUrl"),
                icon: <LinkIcon />,
                onSelect: () => setUrl(""),
              },
              ...(isAdmin
                ? [
                    {
                      id: "share",
                      label: t("settings.look.share"),
                      icon: <PeopleIcon />,
                      onSelect: () => void share(),
                    },
                  ]
                : []),
              {
                id: "delete",
                label: t("common.delete"),
                icon: <TrashIcon />,
                danger: true,
                separator: true,
                onSelect: () => void remove(),
              },
            ]}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => fileRef.current?.click()}>
              <UploadIcon />
              {t("themeEditor.import")}
            </Button>
            <Button onClick={() => setUrl("")}>
              <LinkIcon />
              {t("themeEditor.importUrl")}
            </Button>
          </div>
        )}
        {url !== null && (
          <form
            className="mt-2 flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void importUrl();
            }}
          >
            <Input
              type="url"
              autoFocus
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com/theme.json"
              aria-label={t("themeEditor.importUrlLabel")}
              className="w-auto min-w-0 flex-1"
            />
            <Button type="submit" disabled={fetching || !url.trim()}>
              {t("themeEditor.importUrlGo")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setUrl(null);
                setImportError(null);
              }}
            >
              {t("common.cancel")}
            </Button>
          </form>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void importFile(file);
          }}
        />
      </SettingRow>
      <SettingRow id="look.density" label={t("themeEditor.density")}>
        <ToolbarSelect
          value={density}
          onChange={saveDensity}
          label={t("themeEditor.density")}
          options={(["compact", "normal", "roomy"] as const).map((value) => ({
            value,
            label: t(`themeEditor.densities.${value}`),
          }))}
        />
      </SettingRow>
      <InlineView
        open={!!draft}
        onOpenChange={(open) => {
          if (!open) setDraft(null);
        }}
        title={t("themeEditor.title")}
        icon={<PaintbrushIcon />}
        status={draft?.name}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={() => void saveDraft()}>
              {t("settings.look.saveOwn")}
            </Button>
          </>
        }
      >
        {draft && (
          <ThemeEditor
            value={draft}
            onChange={setDraft}
            density={density}
            onDensityChange={setDensity}
            live
          />
        )}
      </InlineView>
    </>
  );
}

/** Admins: the theme everyone starts with, and themes shared with everyone. */
export function ServerThemeSettings() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const look = useLookState().response;
  // Only themes everyone on the server has can be the default.
  const themes = useThemes().filter(
    (theme) => theme.id !== OWN_THEME && theme.id !== COMMUNITY_THEME,
  );
  if (!look) return null;
  const shared = look.themes ?? [];

  return (
    <>
      <SettingRow
        id="look.serverDefault"
        label={t("settings.look.serverDefault")}
        hint={t("settings.look.serverDefaultHint")}
      >
        <ToolbarSelect
          value={look.defaults.theme ?? SYSTEM_THEME}
          onChange={(value) =>
            void chooseDefaultTheme(value === SYSTEM_THEME ? null : value)
              .then(() => toast.success(t("looks.defaultSaved")))
              .catch(() => toast.error(t("settings.saveFailed")))
          }
          label={t("settings.look.serverDefault")}
          options={[
            { value: SYSTEM_THEME, label: t("settings.look.system") },
            ...themes.map((theme) => ({
              value: theme.id,
              label: themeLabel(theme, t),
            })),
          ]}
        />
      </SettingRow>
      <SettingRow
        id="look.serverThemes"
        label={t("settings.look.serverThemes")}
        hint={t("settings.look.serverThemesHint")}
      >
        {shared.length ? (
          <div
            className="flex flex-col gap-2"
            role="group"
            aria-label={t("settings.look.serverThemes")}
          >
            {shared.map((entry) => (
              <ListRow
                boxed
                key={entry.id}
                icon={<PaintbrushIcon />}
                title={entry.theme.name}
                detail={t(`looks.theme.${entry.theme.base}`)}
                menu={[
                  {
                    id: "remove",
                    label: t("common.delete"),
                    icon: <TrashIcon />,
                    danger: true,
                    onSelect: async () => {
                      const ok = await confirm({
                        title: t("settings.look.removeSharedConfirm", {
                          name: entry.theme.name,
                        }),
                        confirmLabel: t("common.delete"),
                      });
                      if (!ok) return;
                      await removeServerTheme(entry.id).catch(() =>
                        toast.error(t("settings.saveFailed")),
                      );
                    },
                  },
                ]}
              />
            ))}
          </div>
        ) : (
          <p className="flex min-h-control items-center text-normal text-fg-dim">
            {t("settings.look.noServerThemes")}
          </p>
        )}
      </SettingRow>
    </>
  );
}
