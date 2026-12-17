import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Button } from "@/components/button";

import { PlusIcon, TrashIcon } from "@/components/icons";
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
    <div className="flex flex-col gap-2 max-h-sidebar overflow-y-auto pr-1">
      {links.map((link, i) => (
        <div key={i} className="flex items-center gap-1">
          <Input
            value={link.label}
            onChange={(e) => updateLink(i, { label: e.target.value })}
            placeholder={t("homepage.linkLabel")}
            className="h-control text-small flex-1"
          />
          <Input
            value={link.url}
            onChange={(e) => updateLink(i, { url: e.target.value })}
            placeholder="https://..."
            className="h-control text-small flex-1"
          />
          <button
            onClick={() => removeLink(i)}
            className="p-1 text-fg-dim hover:text-error"
          >
            <TrashIcon size={12} />
          </button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={addLink}
        className="mt-1 h-control text-small gap-1"
      >
        <PlusIcon size={12} /> {t("homepage.addLink")}
      </Button>
    </div>
  );
}
