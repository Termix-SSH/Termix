import { useTranslation } from "react-i18next";
import { usePages, usePagePins } from "@/shell/frame/pages";
import { setPinnedPages, togglePinnedPage } from "@/shell/layout/use-layout";
import { Switch } from "@/components/switch";
import { IconButton } from "@/components/button";
import { ChevronUpIcon, ChevronDownIcon } from "@/components/icons";
import { SettingRow } from "../parts";

export function PagePins() {
  const { t } = useTranslation();
  const pages = usePages();
  const { pinned, locked } = usePagePins();
  const displayed = [...pages].sort((a, b) => {
    const rank = (id: string) =>
      pinned.includes(id) ? pinned.indexOf(id) : pinned.length;
    return rank(a.id) - rank(b.id);
  });
  function move(index: number, step: number) {
    const next = [...pinned];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    setPinnedPages(next);
  }
  return (
    <SettingRow id="layout.pages" label={t("frame.layout.pinnedPages")} wide>
      {displayed.map((page) => {
        const index = pinned.indexOf(page.id);
        return (
          <div
            key={page.id}
            className="flex items-center justify-between gap-2"
          >
            <span className="min-w-0 truncate">{page.label}</span>
            <div className="flex shrink-0 items-center gap-2">
              {index >= 0 && (
                <>
                  <IconButton
                    label={t("nav.moveUp")}
                    disabled={locked || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ChevronUpIcon />
                  </IconButton>
                  <IconButton
                    label={t("nav.moveDown")}
                    disabled={locked || index === pinned.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ChevronDownIcon />
                  </IconButton>
                </>
              )}
              <Switch
                aria-label={page.label}
                checked={index >= 0}
                disabled={locked}
                onCheckedChange={() => togglePinnedPage(page.id, pinned)}
              />
            </div>
          </div>
        );
      })}
    </SettingRow>
  );
}
