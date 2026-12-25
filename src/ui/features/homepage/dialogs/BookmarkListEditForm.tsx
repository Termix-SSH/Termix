import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { AddButton, IconButton } from "@/components/button";

import { TrashIcon } from "@/components/icons";
import type {
  BookmarkListConfig,
  BookmarkLink,
  WidgetEditFormProps,
} from "../types.js";

export function BookmarkListEditForm({
  config,
  onChange,
}: WidgetEditFormProps<BookmarkListConfig>) {
  const { t } = useTranslation();
  const { links } = config;

  const updateLink = (i: number, patch: Partial<BookmarkLink>) => {
    const next = links.map((l, idx) => (idx === i ? { ...l, ...patch } : l));
    onChange({ ...config, links: next });
  };

  const removeLink = (i: number) => {
    onChange({ ...config, links: links.filter((_, idx) => idx !== i) });
  };

  const addLink = () => {
    onChange({ ...config, links: [...links, { label: "", url: "" }] });
  };

  return (
    <div className="flex flex-col gap-2 max-h-sidebar overflow-y-auto pe-1">
      {links.map((link, i) => (
        <div key={i} className="flex items-center gap-1">
          <Input
            aria-label={t("homepage.linkLabel")}
            value={link.label}
            onChange={(e) => updateLink(i, { label: e.target.value })}
            placeholder={t("homepage.linkLabel")}
            className="h-control text-small flex-1"
          />
          <Input
            aria-label={t("homepage.url")}
            value={link.url}
            onChange={(e) => updateLink(i, { url: e.target.value })}
            placeholder="https://..."
            className="h-control text-small flex-1"
          />
          <IconButton label={t("common.remove")} onClick={() => removeLink(i)}>
            <TrashIcon />
          </IconButton>
        </div>
      ))}
      <AddButton
        onClick={addLink}
        className="mt-1"
        label={t("homepage.addLink")}
      />
    </div>
  );
}
