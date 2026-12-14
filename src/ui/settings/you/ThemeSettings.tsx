import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { ListRow } from "@/components/list-row";
import { FormActions } from "@/components/form-row";
import { ToolbarSelect } from "@/components/panel-layout";
import { ThemeEditor } from "@/components/theme-editor";
import { useConfirm } from "@/components/surface/surface-scope";
import {
  CopyIcon,
  PaintbrushIcon,
  PencilIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/icons";
import { useTheme } from "@/components/theme-provider";
import {
  addServerTheme,
  chooseDefaultTheme,
  chooseOwnLook,
  removeServerTheme,
  useLookState,
} from "@/look/theme-choice";
import {
  OWN_THEME,
  SYSTEM_THEME,
  effectiveThemeId,
  themeLabel,
  useThemes,
  type ThemeDef,
} from "@/look/theme-registry";
import { useChooseTheme } from "@/look/use-look-theme";
import {
  THEME_FORMAT,
  parseThemeFile,
  type ThemeFile,
} from "@/theme/theme-file";
import type { Density } from "@/theme/tokens";
import { ErrorLine } from "@/components/form-row";
import { SettingRow } from "../parts";
import { useSettings } from "../context";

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

/** Which theme you see, and your own theme made from a copy. */
export function ThemeSettings() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { isAdmin } = useSettings();
  const look = useLookState().response;
  const themes = useThemes();
  const { theme: current } = useTheme();
  const chooseTheme = useChooseTheme();
  const [draft, setDraft] = React.useState<ThemeFile | null>(null);
  const [density, setDensity] = React.useState<Density>(
    look?.density ?? "normal",
  );
  const [copyFrom, setCopyFrom] = React.useState<string>("dark");
  const [importError, setImportError] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const own = look?.own ?? null;
  const shown = effectiveThemeId(current);

  React.useEffect(() => {
    if (look?.density) setDensity(look.density);
  }, [look?.density]);

  const options = [
    { value: SYSTEM_THEME, label: t("settings.look.system") },
    ...themes.map((theme) => ({
      value: theme.id,
      label: themeLabel(theme, t),
    })),
  ];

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

  const startCopy = () => {
    const source = themes.find((theme) => theme.id === copyFrom) ?? themes[0];
    setDraft(
      copyTheme(
        source,
        t("settings.look.copyName", { name: themeLabel(source, t) }),
      ),
    );
  };

  const importFile = async (file: File) => {
    const parsed = parseThemeFile(await file.text());
    if (parsed.ok === false) {
      setImportError(t(`themeEditor.importError.${parsed.error}`));
      return;
    }
    setImportError(null);
    if (await saveOwn(parsed.theme))
      toast.success(t("settings.look.imported", { name: parsed.theme.name }));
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

  if (draft) {
    return (
      <SettingRow
        id="look.ownTheme"
        label={t("settings.look.ownTheme")}
        hint={t("settings.look.editorHint")}
        wide
      >
        <ThemeEditor
          value={draft}
          onChange={setDraft}
          density={density}
          onDensityChange={setDensity}
          live
        />
        <FormActions>
          <Button
            variant="primary"
            onClick={async () => {
              if (!draft.name.trim()) {
                toast.error(t("settings.look.nameNeeded"));
                return;
              }
              const saved = await saveOwn(draft);
              if (saved && density !== (look?.density ?? "normal"))
                saveDensity(density);
              if (saved) setDraft(null);
            }}
          >
            {t("common.save")}
          </Button>
          <Button variant="ghost" onClick={() => setDraft(null)}>
            {t("common.cancel")}
          </Button>
        </FormActions>
      </SettingRow>
    );
  }

  return (
    <>
      <SettingRow
        id="look.theme"
        label={t("settings.look.theme")}
        hint={t("settings.look.themeHint")}
      >
        <ToolbarSelect
          value={options.some((o) => o.value === shown) ? shown : SYSTEM_THEME}
          onChange={chooseTheme}
          label={t("settings.look.theme")}
          options={options}
        />
      </SettingRow>
      <SettingRow
        id="look.ownTheme"
        label={t("settings.look.ownTheme")}
        hint={own ? undefined : t("settings.look.ownThemeHint")}
        error={importError}
      >
        {own ? (
          <ListRow
            icon={<PaintbrushIcon />}
            title={own.name}
            detail={t(`looks.theme.${own.base}`)}
            selected={shown === OWN_THEME}
            onSelect={() => chooseTheme(OWN_THEME)}
            actions={[
              {
                id: "edit",
                label: t("settings.look.edit"),
                icon: <PencilIcon />,
                onSelect: () => setDraft(own),
              },
              ...(isAdmin
                ? [
                    {
                      id: "share",
                      label: t("settings.look.share"),
                      icon: <UploadIcon />,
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
            <ToolbarSelect
              value={copyFrom}
              onChange={setCopyFrom}
              label={t("settings.look.copyFrom")}
              options={themes
                .filter((theme) => theme.id !== OWN_THEME)
                .map((theme) => ({
                  value: theme.id,
                  label: themeLabel(theme, t),
                }))}
            />
            <Button onClick={startCopy}>
              <CopyIcon />
              {t("settings.look.copy")}
            </Button>
            <Button onClick={() => fileRef.current?.click()}>
              <UploadIcon />
              {t("themeEditor.import")}
            </Button>
          </div>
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
        {importError && <ErrorLine>{importError}</ErrorLine>}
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
    </>
  );
}

/** Admins: the theme everyone starts with, and themes shared with everyone. */
export function ServerThemeSettings() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const look = useLookState().response;
  const themes = useThemes().filter((theme) => theme.id !== OWN_THEME);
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
          <div role="listbox" aria-label={t("settings.look.serverThemes")}>
            {shared.map((entry) => (
              <ListRow
                key={entry.id}
                icon={<PaintbrushIcon />}
                title={entry.theme.name}
                detail={t(`looks.theme.${entry.theme.base}`)}
                actions={[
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
