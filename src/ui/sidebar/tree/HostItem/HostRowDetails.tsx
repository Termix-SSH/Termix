import type { ReactNode } from "react";
import { kit } from "@/components/kit-looks";
import type { HostRowFields } from "@/types/host-sidebar-preferences";
import type { Host } from "@/types/ui-types";
import { formatHostAddress } from "./host-row-format";
import type { TrayMode } from "./host-row-model";
import { HostResourceBars } from "./HostResourceBars";

const TAG_CLASS = `rounded-pill px-1 text-small text-fg-dim lowercase ${kit.hoverFill}`;

/** What screen readers get in a compact row instead of the hidden details. */
export function CompactSpoken({ host }: { host: Host }) {
  return (
    <span className="sr-only">
      {formatHostAddress(host, { showUsername: true, showPort: true })}
      {host.tags?.length ? `, ${host.tags.join(", ")}` : ""}
    </span>
  );
}

/** The second line of a compact row. */
export function CompactDetails({
  host,
  rowFields,
  showTags,
  badges,
  actions,
}: {
  host: Host;
  rowFields: HostRowFields;
  showTags: boolean;
  badges: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div
      data-testid="host-details-row"
      className="flex items-center min-w-0 min-h-icon"
    >
      <CompactSpoken host={host} />
      <div
        aria-hidden
        className="flex items-center gap-1 flex-1 min-w-0 overflow-hidden"
      >
        {badges}
        {rowFields.showAddress && (
          <span
            className="text-small text-fg-dim font-mono min-w-0 truncate"
            title={host.ip}
          >
            {formatHostAddress(host, { ...rowFields, showUsername: false })}
          </span>
        )}
        {showTags && !!host.tags?.length && (
          <div className="flex flex-1 basis-0 min-w-0 flex-wrap h-lh text-small overflow-hidden gap-x-1">
            {host.tags.map((tag) => (
              <span
                key={tag}
                data-testid="host-inline-tag"
                className={`${TAG_CLASS} truncate max-w-short-field min-w-0 shrink-0`}
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>
      {actions}
    </div>
  );
}

function TagPills({ tags }: { tags: string[] }) {
  return (
    <div
      aria-hidden
      className="flex items-center gap-1 min-w-0 overflow-hidden"
    >
      {tags.slice(0, 4).map((tag) => (
        <span key={tag} className={`${TAG_CLASS} shrink-0`}>
          {tag}
        </span>
      ))}
      {tags.length > 4 && (
        <span className="text-small text-fg-dim shrink-0">
          +{tags.length - 4}
        </span>
      )}
    </div>
  );
}

/**
 * The tray under a comfortable row. Closed it is clipped to nothing, with a
 * negative margin to cancel the column's gap: a row must keep the height the
 * virtualizer gives it. No transition in hover mode, where the row's height
 * snaps in one frame and an animated tray would overflow it.
 */
const trayClass = (open: boolean) =>
  `overflow-hidden ${open ? "max-h-form-label opacity-100" : "invisible max-h-0 opacity-0 -mt-1"}`;

/** Address, tags, tool buttons and the action tray of a comfortable row. */
export function ComfortableDetails({
  host,
  rowFields,
  showTags,
  showAddress,
  showResources,
  selectionMode,
  mode,
  trayOpen,
  trayShown,
  hasTools,
  tools,
  manage,
}: {
  host: Host;
  rowFields: HostRowFields;
  showTags: boolean;
  showAddress: boolean;
  showResources: boolean;
  selectionMode: boolean;
  mode: TrayMode;
  /** The chevron opened the tray. */
  trayOpen: boolean;
  trayShown: boolean;
  hasTools: boolean;
  tools: ReactNode;
  manage: ReactNode;
}) {
  // These modes show the tools above the tray, so the tray holds no second set.
  const toolsAbove =
    mode === "always" || mode === "actionsOnly" || mode === "click";
  const toolsShownAbove =
    mode === "always" ||
    mode === "actionsOnly" ||
    (mode === "click" && trayOpen);
  const bars =
    showResources &&
    ((host.cpu != null && host.cpu > 0) || (host.ram != null && host.ram > 0));
  return (
    <>
      {showAddress && (
        <span aria-hidden className="text-small text-fg-dim truncate font-mono">
          {formatHostAddress(host, rowFields)}
        </span>
      )}
      {showTags && !!host.tags?.length && <TagPills tags={host.tags} />}
      {!selectionMode && toolsShownAbove && hasTools && (
        <div className="flex items-center flex-wrap gap-1">{tools}</div>
      )}
      <div className={trayClass(trayShown)}>
        {bars && <HostResourceBars host={host} />}
        <div className={`flex flex-col gap-1 ${toolsAbove ? "" : "pt-1"}`}>
          {!toolsAbove && hasTools && (
            <div className="flex items-center flex-wrap gap-0">{tools}</div>
          )}
          <div
            className={`flex items-center gap-0 ${kit.lineTop} ${toolsAbove ? "pt-1" : "pt-1 mt-0"}`}
          >
            {manage}
          </div>
        </div>
      </div>
    </>
  );
}

/** The buttons a compact row keeps on the line it has. */
export function CompactActions({
  mode,
  open,
  tools,
  manage,
  toggle,
}: {
  mode: TrayMode;
  /** Opened by the chevron, the menu or hover. */
  open: boolean;
  tools: ReactNode;
  manage: ReactNode;
  toggle: ReactNode;
}) {
  const manageShown = mode === "always" || open;
  return (
    <div className="flex items-center min-w-0 max-w-full shrink-0 ms-auto">
      <div
        data-testid="host-inline-actions"
        className={`flex items-center gap-1 min-w-0 overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 ${manageShown || mode === "actionsOnly" ? "" : "hidden"}`}
      >
        {tools}
        <div className={manageShown ? "flex items-center gap-1" : "hidden"}>
          {manage}
        </div>
      </div>
      {toggle}
    </div>
  );
}
