import { WidgetLink } from "./widget-link";
import { useTranslation } from "@/app-api";
import { LinkExternalIcon, ListUnorderedIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import type {
  LinkTreeConfig,
  LinkTreeLink,
  WidgetComponentProps,
} from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/components/widget-title";

import { kit } from "@/components/kit-looks";
function TreeLink({
  link,
  compact,
  isReadOnly,
}: {
  link: LinkTreeLink;
  compact: boolean;
  isReadOnly?: boolean;
}) {
  return (
    <WidgetLink url={link.url} off={isReadOnly} className="block no-underline">
      <div
        className={`group flex items-center gap-1 ${compact ? "py-0" : "py-1"} ps-2 pe-1 overflow-hidden ${kit.hover}`}
      >
        <LinkExternalIcon
          size={12}
          className="shrink-0 text-fg-dim group-hover:text-accent"
        />
        <div className="flex flex-col min-w-0">
          <span className="text-small font-strong text-fg truncate">
            {link.label}
          </span>
          {!compact && link.description && (
            <span className="text-small text-fg-dim truncate">
              {link.description}
            </span>
          )}
        </div>
      </div>
    </WidgetLink>
  );
}

function LinkTreeWidget({
  widget,
  config,
  isReadOnly,
}: WidgetComponentProps<LinkTreeConfig>) {
  const { t } = useTranslation();
  const { sections, compact } = config;

  if (sections.length === 0) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homepage.noSections")}
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle
        title={widget.title}
        icon={<ListUnorderedIcon size={12} />}
      />
      <div className="flex-1 overflow-auto">
        {sections.map((section, si) => (
          <div key={si}>
            {section.heading && (
              <div
                className={`flex items-center gap-1 px-2 pt-2 pb-0 ${kit.lineBottom}`}
              >
                <span className="text-small font-strong text-fg-dim truncate">
                  {section.heading}
                </span>
              </div>
            )}
            {section.links.map((link, li) => (
              <TreeLink
                key={li}
                link={link}
                compact={compact}
                isReadOnly={isReadOnly}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

registerWidget<LinkTreeConfig>({
  id: "link_tree",
  name: "Link Tree",
  description: "Grouped links organized into labeled sections",
  category: "links",
  icon: <ListUnorderedIcon size={16} />,
  defaultConfig: { sections: [], compact: false },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 12 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 4 },
  component: LinkTreeWidget,
});
