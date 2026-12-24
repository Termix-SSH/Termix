import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Kbd, KbdKey } from "@/components/kbd";
import { kit } from "@/components/kit-looks";

/** The editor's keyboard shortcuts, shown above the text. */
export function FileViewerShortcuts({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const keyLook = `px-2 py-1 rounded-control text-small ${kit.content}`;
  const groups: { title: string; keys: [string, string][] }[] = [
    {
      title: t("fileManager.searchAndReplace"),
      keys: [
        [t("fileManager.search"), "Ctrl+F"],
        [t("fileManager.replace"), "Ctrl+H"],
        [t("fileManager.findNext"), "F3"],
        [t("fileManager.findPrevious"), "Shift+F3"],
      ],
    },
    {
      title: t("fileManager.editing"),
      keys: [
        [t("fileManager.save"), "Ctrl+S"],
        [t("fileManager.selectAll"), "Ctrl+A"],
        [t("fileManager.undo"), "Ctrl+Z"],
        [t("fileManager.redo"), "Ctrl+Y"],
        [t("fileManager.toggleComment"), "Ctrl+/"],
        [t("fileManager.autoComplete"), "Ctrl+Space"],
        [t("fileManager.moveLineUp"), "Alt+↑"],
        [t("fileManager.moveLineDown"), "Alt+↓"],
        [t("fileManager.leaveEditor"), "Esc, Tab"],
      ],
    },
  ];

  return (
    <div className={`flex-shrink-0 p-4 ${kit.hoverFill} ${kit.lineBottom}`}>
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-normal font-strong">
          {t("fileManager.keyboardShortcuts")}
        </h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          className="h-6 w-6 p-0"
          title={t("common.close")}
          aria-label={t("common.close")}
        >
          ×
        </Button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-small">
        {groups.map((group) => (
          <div key={group.title} className="space-y-2">
            <h4 className="font-strong text-fg-dim">{group.title}</h4>
            <div className="space-y-1">
              {group.keys.map(([label, key]) => (
                <div key={key} className="flex justify-between">
                  <span>{label}</span>
                  <Kbd className={keyLook}>
                    <KbdKey className={keyLook}>{key}</KbdKey>
                  </Kbd>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
