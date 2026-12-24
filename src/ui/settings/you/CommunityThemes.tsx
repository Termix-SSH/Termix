import "@/i18n/parts/look-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { List, ListRow } from "@/components/list";
import { ThemeSwatch } from "@/components/look-controls";
import { SearchBox } from "@/components/search-box";
import { LoadingState } from "@/components/loading-state";
import { PaintbrushIcon } from "@/components/icons";
import { useConfirm } from "@/components/surface/surface-scope";
import { useTheme } from "@/components/theme-provider";
import {
  getCommunityTheme,
  listCommunityThemes,
  type GalleryTheme,
} from "@/api/look-api";
import {
  chooseCommunityTheme,
  chooseOwnLook,
  useLookState,
} from "@/look/theme-choice";
import { COMMUNITY_THEME, OWN_THEME } from "@/look/theme-registry";
import { useChooseTheme } from "@/look/use-look-theme";
import { SettingRow } from "../parts";

/**
 * Themes from Termix-Registry. Applying one keeps a copy on the account, so
 * it stays when the registry can't be reached.
 */
export function CommunityThemes() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const look = useLookState().response;
  const { theme: current } = useTheme();
  const chooseTheme = useChooseTheme();
  const [themes, setThemes] = React.useState<GalleryTheme[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const applied =
    current === COMMUNITY_THEME ? (look?.community?.id ?? null) : null;

  const load = React.useCallback(() => {
    setFailed(false);
    listCommunityThemes()
      .then(setThemes)
      .catch(() => setFailed(true));
  }, []);
  React.useEffect(load, [load]);

  /** Fetches the theme, then does something with it. One at a time. */
  const withTheme = async (
    entry: GalleryTheme,
    then: (theme: Awaited<ReturnType<typeof getCommunityTheme>>) => unknown,
  ) => {
    if (busy) return;
    setBusy(entry.id);
    try {
      let theme;
      try {
        theme = await getCommunityTheme(entry.id);
      } catch {
        toast.error(t("communityThemes.unreachable"));
        return;
      }
      await then(theme);
    } catch {
      toast.error(t("settings.saveFailed"));
    } finally {
      setBusy(null);
    }
  };

  const apply = (entry: GalleryTheme) =>
    withTheme(entry, async (theme) => {
      await chooseCommunityTheme(entry.id, theme);
      chooseTheme(COMMUNITY_THEME);
    });

  const copyToOwn = (entry: GalleryTheme) =>
    withTheme(entry, async (theme) => {
      if (look?.own) {
        const ok = await confirm({
          title: t("settings.look.replaceOwnConfirm", { name: look.own.name }),
          confirmLabel: t("settings.look.replace"),
        });
        if (!ok) return;
      }
      await chooseOwnLook({ theme });
      chooseTheme(OWN_THEME);
      toast.success(t("communityThemes.copied", { name: theme.name }));
    });

  const query = search.trim().toLowerCase();
  const shown = (themes ?? []).filter((entry) =>
    `${entry.name} ${entry.author}`.toLowerCase().includes(query),
  );

  return (
    <SettingRow
      id="look.community"
      label={t("communityThemes.title")}
      hint={t("communityThemes.hint")}
      wide
    >
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <span className="text-normal text-fg-dim">
            {t("communityThemes.unreachable")}
          </span>
          <Button onClick={load}>{t("connection.retry")}</Button>
        </div>
      ) : !themes ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-2">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t("communityThemes.search")}
          />
          <List
            label={t("communityThemes.title")}
            empty={
              <p className="flex min-h-row items-center px-2 text-normal text-fg-dim">
                {t("communityThemes.none")}
              </p>
            }
          >
            {shown.map((entry) => (
              <ListRow
                key={entry.id}
                icon={<ThemeSwatch swatch={entry.preview} />}
                title={entry.name}
                detail={[entry.author, t(`looks.theme.${entry.base}`)]
                  .filter(Boolean)
                  .join(" | ")}
                selected={applied === entry.id}
                actions={
                  <Button
                    variant="ghost"
                    disabled={busy !== null || applied === entry.id}
                    onClick={() => void apply(entry)}
                  >
                    {applied === entry.id
                      ? t("communityThemes.applied")
                      : t("communityThemes.apply")}
                  </Button>
                }
                menu={[
                  {
                    id: "own",
                    label: t("communityThemes.useAsOwn"),
                    icon: <PaintbrushIcon />,
                    onSelect: () => void copyToOwn(entry),
                  },
                ]}
              />
            ))}
          </List>
        </div>
      )}
    </SettingRow>
  );
}
