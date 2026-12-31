import { useTranslation } from "@/app-api";
import { NoteIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import {
  GRID_SIZE,
  type NotesConfig,
  type WidgetComponentProps,
} from "../types.js";
import { WidgetTitle } from "@/components/widget-title";

function NotesWidget({ widget, config }: WidgetComponentProps<NotesConfig>) {
  const { t } = useTranslation();
  const { content, backgroundColor } = config;

  return (
    <div
      className="flex flex-col w-full h-full overflow-hidden"
      style={{ background: backgroundColor || undefined }}
    >
      <WidgetTitle title={widget.title} icon={<NoteIcon size={12} />} />
      <div className="flex-1 overflow-auto p-3">
        <pre className="text-small text-fg whitespace-pre-wrap break-words font-ui select-text w-full">
          {content || (
            <span className="text-fg-dim italic">
              {t("homepage.emptyNote")}
            </span>
          )}
        </pre>
      </div>
    </div>
  );
}

registerWidget<NotesConfig>({
  id: "notes",
  name: "Notes",
  description: "A text notes widget",
  category: "info",
  icon: <NoteIcon size={16} />,
  defaultConfig: { content: "" },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: NotesWidget,
});
