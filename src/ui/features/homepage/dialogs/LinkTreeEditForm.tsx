import { useTranslation } from "@/app-api";
import { TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { AddButton, IconButton } from "@/components/button";
import { Checkbox } from "@/components/checkbox";

import type {
  LinkTreeConfig,
  LinkTreeSection,
  LinkTreeLink,
  WidgetEditFormProps,
} from "../types.js";

import { kit } from "@/components/kit-looks";
export function LinkTreeEditForm({
  config,
  onChange,
}: WidgetEditFormProps<LinkTreeConfig>) {
  const { t } = useTranslation();
  const { sections, compact } = config;

  const updateSection = (si: number, patch: Partial<LinkTreeSection>) => {
    onChange({
      ...config,
      sections: sections.map((s, i) => (i === si ? { ...s, ...patch } : s)),
    });
  };
  const removeSection = (si: number) =>
    onChange({ ...config, sections: sections.filter((_, i) => i !== si) });
  const addSection = () =>
    onChange({
      ...config,
      sections: [...sections, { heading: "", links: [] }],
    });

  const updateLink = (si: number, li: number, patch: Partial<LinkTreeLink>) => {
    const newSections = sections.map((s, i) => {
      if (i !== si) return s;
      return {
        ...s,
        links: s.links.map((l, j) => (j === li ? { ...l, ...patch } : l)),
      };
    });
    onChange({ ...config, sections: newSections });
  };
  const removeLink = (si: number, li: number) => {
    const newSections = sections.map((s, i) =>
      i !== si ? s : { ...s, links: s.links.filter((_, j) => j !== li) },
    );
    onChange({ ...config, sections: newSections });
  };
  const addLink = (si: number) => {
    const newSections = sections.map((s, i) =>
      i !== si ? s : { ...s, links: [...s.links, { label: "", url: "" }] },
    );
    onChange({ ...config, sections: newSections });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 max-h-sidebar overflow-y-auto pe-1">
        {sections.map((section, si) => (
          <div key={si} className={`flex flex-col gap-1 p-2 ${kit.lineBox}`}>
            <div className="flex items-center gap-1">
              <Input
                aria-label={t("homepage.sectionHeading")}
                value={section.heading}
                onChange={(e) => updateSection(si, { heading: e.target.value })}
                placeholder={t("homepage.sectionHeading")}
                className="h-control text-small flex-1 font-strong"
              />
              <IconButton
                label={t("common.remove")}
                onClick={() => removeSection(si)}
              >
                <TrashIcon />
              </IconButton>
            </div>
            <div className="flex flex-col gap-1 ps-2">
              {section.links.map((link, li) => (
                <div key={li} className="flex items-center gap-1">
                  <Input
                    aria-label={t("homepage.linkLabel")}
                    value={link.label}
                    onChange={(e) =>
                      updateLink(si, li, { label: e.target.value })
                    }
                    placeholder={t("homepage.linkLabel")}
                    className="h-control text-small flex-1"
                  />
                  <Input
                    aria-label={t("homepage.url")}
                    value={link.url}
                    onChange={(e) =>
                      updateLink(si, li, { url: e.target.value })
                    }
                    placeholder="https://..."
                    className="h-control text-small flex-1"
                  />
                  <IconButton
                    label={t("common.remove")}
                    onClick={() => removeLink(si, li)}
                  >
                    <TrashIcon />
                  </IconButton>
                </div>
              ))}
              <AddButton
                variant="ghost"
                className="self-start"
                onClick={() => addLink(si)}
                label={t("homepage.addLink")}
              />
            </div>
          </div>
        ))}
        <AddButton
          onClick={addSection}
          className="mt-1"
          label={t("homepage.addSection")}
        />
      </div>
      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={compact}
          onCheckedChange={(checked) =>
            onChange({ ...config, compact: checked === true })
          }
        />
        {t("homepage.compactMode")}
      </label>
    </div>
  );
}
