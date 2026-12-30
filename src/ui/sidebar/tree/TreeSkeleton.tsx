import { useTranslation } from "@/app-api";
import { kit } from "@/components/kit-looks";
import { LoadingState } from "@/components/loading-state";

const WIDTHS = [28, 20, 24, 20, 28, 20];

/** The tree's shape while the hosts load. */
export function TreeSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="relative flex flex-col flex-1 min-h-0">
      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2 space-y-1">
        {WIDTHS.map((width, index) => (
          <div
            key={index}
            className={`flex items-center gap-2 px-3 py-2 ${index % 2 === 1 ? "ms-4" : ""}`}
          >
            <div
              className={`size-3 rounded-control shrink-0 ${kit.hoverFill}`}
            />
            <div
              className={`h-3 rounded-control ${kit.hoverFill}`}
              style={{ width: `${width * 3}px` }}
            />
          </div>
        ))}
        <LoadingState label={t("hosts.loadingHosts")} />
      </div>
    </div>
  );
}
