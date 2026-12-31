import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";

/** Done, undo and redo, the first buttons while cards are being arranged. */
export function LayoutEditButtons({
  onDone,
  canUndo,
  canRedo,
  onStep,
}: {
  onDone: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onStep: (way: "undo" | "redo") => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Button variant="primary" onClick={onDone}>
        {t("tileGrid.done")}
      </Button>
      <Button
        disabled={!canUndo}
        aria-keyshortcuts="Control+Z Meta+Z"
        onClick={() => onStep("undo")}
      >
        {t("dashboard.edit.undo")}
      </Button>
      <Button
        disabled={!canRedo}
        aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Shift+Z"
        onClick={() => onStep("redo")}
      >
        {t("dashboard.edit.redo")}
      </Button>
    </>
  );
}
