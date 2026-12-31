import { useTranslation } from "@/app-api";
import { TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { AddButton, IconButton } from "@/components/button";

import type {
  SearchLinksConfig,
  SearchLinkShortcut,
  WidgetEditFormProps,
} from "../types.js";

import { kit } from "@/components/kit-looks";
export function SearchLinksEditForm({
  config,
  onChange,
}: WidgetEditFormProps<SearchLinksConfig>) {
  const { t } = useTranslation();
  const { shortcuts } = config;

  const update = (i: number, patch: Partial<SearchLinkShortcut>) => {
    onChange({
      ...config,
      shortcuts: shortcuts.map((s, idx) =>
        idx === i ? { ...s, ...patch } : s,
      ),
    });
  };
  const remove = (i: number) =>
    onChange({ ...config, shortcuts: shortcuts.filter((_, idx) => idx !== i) });
  const add = () =>
    onChange({
      ...config,
      shortcuts: [...shortcuts, { label: "", queryTemplate: "" }],
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 max-h-list overflow-y-auto pe-1">
        {shortcuts.map((s, i) => (
          <div key={i} className={`flex flex-col gap-1 p-2 ${kit.lineBox}`}>
            <div className="flex items-center gap-1">
              <Input
                aria-label={t("homepage.icon")}
                value={s.icon ?? ""}
                onChange={(e) =>
                  update(i, { icon: e.target.value || undefined })
                }
                placeholder="🔍"
                className="h-control text-small w-action-row text-center"
              />
              <Input
                aria-label={t("homepage.linkLabel")}
                value={s.label}
                onChange={(e) => update(i, { label: e.target.value })}
                placeholder={t("homepage.linkLabel")}
                className="h-control text-small flex-1"
              />
              <IconButton label={t("common.remove")} onClick={() => remove(i)}>
                <TrashIcon />
              </IconButton>
            </div>
            <Input
              aria-label={t("homepage.url")}
              value={s.queryTemplate}
              onChange={(e) => update(i, { queryTemplate: e.target.value })}
              placeholder="https://example.com/search?q={q}"
              className="h-control text-small"
            />
          </div>
        ))}
        <AddButton
          onClick={add}
          className="mt-1"
          label={t("homepage.addSearchShortcut")}
        />
      </div>
    </div>
  );
}
