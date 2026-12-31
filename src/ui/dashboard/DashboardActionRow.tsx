import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { LayoutEditButtons } from "@/components/card-grid/LayoutEditButtons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { KebabHorizontalIcon } from "@/components/icons";
import { ActionRow } from "@/components/pane";
import { useHelpLinks } from "./help-links";

/** The dashboard's top row: arranging it, and the help menu. */
export function DashboardActionRow({
  editMode,
  canUndo,
  canRedo,
  onStep,
  onStart,
  onDone,
  onReset,
}: {
  editMode: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onStep: (direction: "undo" | "redo") => void;
  onStart: () => void;
  onDone: () => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const help = useHelpLinks();
  return (
    <ActionRow
      end={
        editMode ? (
          <span className="hidden truncate text-small text-fg-dim lg:inline">
            {t("dashboard.edit.hint")}
          </span>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                title={t("dashboardTab.help")}
                aria-label={t("dashboardTab.help")}
              >
                <KebabHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {help.map((link) => (
                <DropdownMenuItem key={link.label} onClick={link.open}>
                  {link.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      {editMode ? (
        <>
          <LayoutEditButtons
            onDone={onDone}
            canUndo={canUndo}
            canRedo={canRedo}
            onStep={onStep}
          />
          <Button variant="ghost" onClick={onReset}>
            {t("tileGrid.reset")}
          </Button>
        </>
      ) : (
        <Button onClick={onStart}>{t("dashboard.edit.start")}</Button>
      )}
    </ActionRow>
  );
}
