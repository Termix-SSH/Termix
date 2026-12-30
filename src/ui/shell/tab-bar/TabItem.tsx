import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { middleClickClose } from "@/components/close-row";
import { BarTab, RowEndButton } from "@/components/frame-kit";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/context-menu";
import { SyncIcon } from "@/components/icons";
import { tabIcon } from "@/shell/tabUtils";
import { isSessionTabType } from "@/registry/tab-registry";
import { cn } from "@/lib/utils";
import { fieldClass } from "@/components/control-styles";
import { type Tab } from "@/types/ui-types";
import { ActionSlot } from "@/shell/ActionSlot";
import { TabMenuItems } from "@/shell/frame/TabMenu";
import { useTranslation } from "@/app-api";
import { useActionSlot } from "@/hooks/use-action-slot";
import { PluginIcon } from "../plugin-icon";
import { CarefulMark } from "@/components/careful-mark";
import { TabColorMark } from "./TabColorMark";

/** A tab's right click menu: the same one the host tool row offers. */
function WithMenu({
  tab,
  onRename,
  children,
}: {
  tab: Tab;
  onRename?: () => void;
  children: ReactNode;
}) {
  const renamed = useRef(false);
  if (tab.type === "dashboard") return <>{children}</>;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        // The closing menu would take focus from the name field.
        onCloseAutoFocus={(event) => {
          if (renamed.current) event.preventDefault();
          renamed.current = false;
        }}
      >
        <TabMenuItems
          tab={tab}
          menu="context"
          onRename={
            onRename &&
            (() => {
              renamed.current = true;
              onRename();
            })
          }
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The small buttons before a tab's close button, nothing when it has none. */
function TabTools({
  tab,
  active,
  onRefresh,
}: {
  tab: Tab;
  active: boolean;
  onRefresh?: () => void;
}) {
  const { t } = useTranslation();
  const handle = tab.terminalRef?.current;
  const inline = useActionSlot("tab.inline", { tab, handle });
  if (!onRefresh && !inline.length) return null;
  return (
    // Every tab keeps the room, so tabs never change width on hover.
    <span
      className={cn(
        "flex items-center empty:hidden",
        !active &&
          "opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      {onRefresh && (
        <RowEndButton
          always
          tabIndex={-1}
          label={t("nav.refreshTab")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onRefresh}
        >
          <SyncIcon />
        </RowEndButton>
      )}
      {/* Plugins add small buttons here, invoked with the tab's surface handle. */}
      <ActionSlot
        slotId="tab.inline"
        when={{ tab, handle }}
        context={() => [handle, tab]}
        renderItem={(contribution, invoke) => (
          <RowEndButton
            always
            tabIndex={-1}
            label={t(contribution.titleKey)}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={invoke}
          >
            {contribution.icon && <PluginIcon icon={contribution.icon} />}
          </RowEndButton>
        )}
      />
    </span>
  );
}

function RenameInput({
  initial,
  onDone,
}: {
  initial: string;
  /** The new name, or null when cancelled. */
  onDone: (name: string | null) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // After the closing menu has let go of focus.
    const timer = setTimeout(() => input.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);
  const commit = () => onDone(value.trim() || null);
  return (
    <input
      ref={input}
      value={value}
      aria-label={t("nav.renameTab")}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== "Escape") return;
        e.preventDefault();
        // The field goes away, so focus goes back to its tab.
        const beside = e.currentTarget.parentElement;
        const own = beside?.querySelector<HTMLElement>("[role=tab]");
        if (e.key === "Enter") commit();
        else onDone(null);
        setTimeout(() => own?.focus(), 0);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={cn(fieldClass, "h-6 w-compact-list px-1")}
    />
  );
}

/** What a tab asks of the bar. The same object for the bar's whole life. */
export interface TabItemActions {
  activate: (id: string) => void;
  close: (id: string) => unknown;
  refresh: (id: string) => void;
  rename: (id: string, label: string) => void;
  dragStart: (event: React.PointerEvent<HTMLElement>, id: string) => void;
  setEl: (id: string, el: HTMLDivElement | null) => void;
}

/**
 * One tab of the bar. Memoized, so switching tabs redraws only the two that
 * changed.
 */
export const TabItem = memo(function TabItem({
  tab,
  number,
  active,
  bottom,
  shift,
  dragging,
  canRename,
  closeButton,
  refreshButton,
  titleMaxPx,
  actions,
}: {
  tab: Tab;
  /** The Alt+number this tab answers to, when numbers are on. */
  number?: number;
  active: boolean;
  bottom: boolean;
  /** How far this tab moves aside while another is dragged. */
  shift?: number;
  /** This tab is the one being dragged. */
  dragging: boolean;
  canRename: boolean;
  closeButton: React.ComponentProps<typeof BarTab>["closeButton"];
  refreshButton: boolean;
  titleMaxPx: number | null;
  /** Changes when a tab handle attaches, which buttons here may read. */
  handles: number;
  actions: TabItemActions;
}) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
  const dashboard = tab.type === "dashboard";
  const onClose =
    dashboard || renaming ? undefined : () => void actions.close(tab.id);
  return (
    <WithMenu
      tab={tab}
      onRename={canRename ? () => setRenaming(true) : undefined}
    >
      <BarTab
        ref={(el) => actions.setEl(tab.id, el)}
        icon={
          <>
            {number !== undefined && (
              <span className="shrink-0 text-small tabular-nums text-fg-dim">
                {number}
              </span>
            )}
            <TabColorMark hostId={tab.host?.id} />
            {tabIcon(tab.type)}
          </>
        }
        label={
          dashboard || renaming ? undefined : (
            <>
              {tab.label}
              <CarefulMark host={tab.host} className="ms-1 align-middle" />
              {tab.group && (
                <span className="sr-only">
                  {t("nav.inGroup", { name: tab.group })}
                </span>
              )}
            </>
          )
        }
        labelStyle={titleMaxPx ? { maxWidth: titleMaxPx } : undefined}
        title={dashboard ? t("nav.dashboard") : tab.label}
        aria-label={dashboard ? t("nav.dashboard") : undefined}
        active={active}
        bottom={bottom}
        tools={
          dashboard || renaming ? undefined : (
            <TabTools
              tab={tab}
              active={active}
              onRefresh={
                refreshButton && isSessionTabType(tab.type)
                  ? () => actions.refresh(tab.id)
                  : undefined
              }
            />
          )
        }
        onClose={onClose}
        closeButton={closeButton}
        closeLabel={t("nav.close")}
        onClick={() => actions.activate(tab.id)}
        {...middleClickClose(onClose)}
        onPointerDown={(e) => {
          if (e.button !== 0 || dashboard || renaming) return;
          actions.dragStart(e, tab.id);
        }}
        style={{
          // A transform only while a drag shifts tabs: a lasting
          // translateX(0) opts each tab out of pixel snapping.
          transform: shift === undefined ? undefined : `translateX(${shift}px)`,
          opacity: dragging ? 0 : 1,
          cursor: dashboard ? "pointer" : dragging ? "grabbing" : "grab",
        }}
        className={dashboard ? "px-3" : "max-w-tab md:max-w-none"}
      >
        {renaming && (
          <RenameInput
            initial={tab.customLabel || tab.label}
            onDone={(name) => {
              if (name) actions.rename(tab.id, name);
              setRenaming(false);
            }}
          />
        )}
      </BarTab>
    </WithMenu>
  );
});
