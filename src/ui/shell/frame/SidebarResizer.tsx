import { useTranslation } from "@/app-api";
import { kit } from "@/components/kit-looks";
import { inlineSign } from "@/i18n/direction";
import { useShell } from "@/shell/controller/shell-context";
import {
  clampWidth,
  DOCK_MAX_WIDTH,
  DOCK_MIN_WIDTH,
} from "../controller/use-regions";

/** The sidebar's edge, dragged or nudged with the arrow keys. */
export function SidebarResizer({ right }: { right: boolean }) {
  const { t } = useTranslation();
  const left = useShell((shell) => shell.regions.left);
  return (
    <div
      role="separator"
      aria-label={t("frame.resizeSidebar")}
      aria-orientation="vertical"
      aria-valuenow={left.width}
      aria-valuemin={DOCK_MIN_WIDTH}
      aria-valuemax={DOCK_MAX_WIDTH}
      tabIndex={0}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -10, ArrowRight: 10 }[event.key];
        if (!step) return;
        event.preventDefault();
        // `right` is the end side, which is the left edge in RTL.
        const grow = (right ? -step : step) * inlineSign();
        left.setWidth(clampWidth(left.width + grow));
      }}
      onMouseDown={left.startResize}
      onDoubleClick={left.resetWidth}
      className={
        `absolute inset-y-0 w-1 cursor-col-resize ${kit.focusFillOn} ` +
        (right ? "inset-s-0" : "inset-e-0")
      }
    />
  );
}
