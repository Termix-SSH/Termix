import { closeRowProps } from "@/components/close-row";
import { useConfirm } from "@/components/surface/surface-hooks";
import { getTabType, isPersistentTabType } from "@/registry/tab-registry";
import { ComponentSlot } from "@/shell/ActionSlot";

import { tabIcon } from "@/shell/tabUtils";
import {
  getSessionTimeoutMinutes,
  getActiveSessions,
  deleteOpenTab,
  type ActiveSessionInfo,
  type OpenTabRecord,
} from "@/api/open-tabs-api";
import { type Tab, type TabType } from "@/types/ui-types";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/panel-layout";
import { SearchBox } from "@/components/search-box";
import {
  List,
  ListBadge,
  ListGroup,
  ListRow,
  ListRowAction,
} from "@/components/list";
import { TableLayout } from "@/components/layouts/layouts";
import type { RowAction } from "@/components/row-actions";
import { cn } from "@/lib/utils";
import { usePageVisibleInterval } from "@/hooks/use-page-visible-interval";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";
import { useTranslation } from "@/app-api";
import { useState, useEffect, useRef, useCallback } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  LinkExternalIcon,
  PencilIcon,
  PlugIcon,
  XIcon,
} from "@/components/icons";

import { kit } from "@/components/kit-looks";
/** Saved connection tabs: the ones reopened after login. */
function isConnectionTabType(type: TabType): boolean {
  return isPersistentTabType(type);
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function sessionsUnchanged(
  prev: ActiveSessionInfo[],
  next: ActiveSessionInfo[],
): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (
      a.sessionId !== b.sessionId ||
      a.hostId !== b.hostId ||
      a.hostName !== b.hostName ||
      a.tabInstanceId !== b.tabInstanceId ||
      a.isConnected !== b.isConnected ||
      a.createdAt !== b.createdAt
    ) {
      return false;
    }
  }
  return true;
}

/** Time left before a background session ends, or null once it is due. */
function expiryRemaining(updatedAt: string, ttlMinutes: number): string | null {
  const elapsed = Date.now() - new Date(updatedAt).getTime();
  const remaining = ttlMinutes * 60 * 1000 - elapsed;
  if (remaining <= 0) return null;
  return formatDuration(remaining);
}

function ConnectionRow({
  isActive,
  isLive,
  tabType,
  name,
  hostName,
  subLabel,
  icon,
  onSwitch,
  onClose,
  switchTitle,
  closeTitle,
  faded,
  onRename,
  onMove,
  isDragging,
  dropTarget,
  ...rest
}: {
  isActive?: boolean;
  isLive: boolean;
  tabType: string;
  name: string;
  hostName?: string;
  subLabel: string;
  icon: React.ReactNode;
  onSwitch: () => void;
  onClose: () => void;
  switchTitle: string;
  closeTitle: string;
  faded?: boolean;
  onRename?: (newLabel: string) => void;
  /** Moves the row, for when dragging is not possible. */
  onMove?: { up?: () => void; down?: () => void };
  isDragging?: boolean;
  dropTarget?: boolean;
} & Pick<React.HTMLAttributes<HTMLDivElement>, "onPointerDown" | "style"> & {
    ref?: React.Ref<HTMLDivElement>;
  }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);

  // A closing menu puts focus back on its button first, so focus the field after.
  useEffect(() => {
    if (!editing) return;
    const timer = setTimeout(() => inputRef.current?.select(), 0);
    return () => clearTimeout(timer);
  }, [editing]);

  function commitEdit() {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== name && onRename) {
      onRename(trimmed);
    }
    setEditing(false);
  }

  const registered = getTabType(tabType)?.titleKey;
  // Tab types are labelled by their registered title.
  const typeLabel = registered ? t(registered) : tabType;
  const stop = (e: React.PointerEvent) => e.stopPropagation();

  const menu: RowAction[] = [
    {
      id: "switch",
      label: switchTitle,
      icon: <LinkExternalIcon />,
      onSelect: onSwitch,
    },
    ...(onRename
      ? [
          {
            id: "rename",
            label: t("connections.rename"),
            icon: <PencilIcon />,
            onSelect: () => {
              setEditValue(name);
              setEditing(true);
            },
          },
        ]
      : []),
    ...(["up", "down"] as const).flatMap((way) => {
      const move = onMove?.[way];
      if (!move) return [];
      return [
        {
          id: way,
          label: t(way === "up" ? "common.moveUp" : "common.moveDown"),
          icon: way === "up" ? <ArrowUpIcon /> : <ArrowDownIcon />,
          onSelect: move,
        },
      ];
    }),
    {
      id: "close",
      label: closeTitle,
      icon: <XIcon />,
      danger: true,
      separator: true,
      onSelect: onClose,
    },
  ];

  return (
    <ListRow
      {...rest}
      {...closeRowProps(onClose)}
      tone={isLive ? "success" : "muted"}
      selected={isActive}
      active={editing}
      dimmed={faded || isDragging}
      onSelect={!editing ? onSwitch : undefined}
      className={cn(dropTarget && kit.pickedTop)}
      icon={icon}
      title={
        editing ? (
          <input
            ref={inputRef}
            aria-label={t("connections.rename")}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commitEdit();
              if (e.key === "Escape") setEditing(false);
            }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={stop}
            className={`w-full min-w-0 bg-transparent text-normal font-strong text-fg outline-none ${kit.pickedBottom}`}
          />
        ) : (
          name
        )
      }
      badges={<ListBadge>{typeLabel}</ListBadge>}
      detail={
        <Facts>
          {hostName && hostName !== name ? <span>{hostName}</span> : null}
          <span>{subLabel}</span>
        </Facts>
      }
      actions={
        editing ? (
          <ListRowAction
            label={t("common.save")}
            tone="brand"
            onPointerDown={stop}
            onMouseDown={(e) => e.preventDefault()}
            onClick={commitEdit}
          >
            <CheckIcon />
          </ListRowAction>
        ) : (
          <ListRowAction
            label={closeTitle}
            tone="destructive"
            onPointerDown={stop}
            onClick={onClose}
          >
            <XIcon />
          </ListRowAction>
        )
      }
      menu={editing ? undefined : menu}
    />
  );
}

export function ConnectionsPanel({
  tabs,
  activeTabId,
  allHosts,
  backgroundTabRecords,
  onSwitchToTab,
  onCloseTab,
  onReopenTab,
  onForgetBackground,
  onRenameTab,
  onReorderTabs,
}: {
  tabs: Tab[];
  activeTabId: string;
  allHosts: { id: string; name: string }[];
  backgroundTabRecords: OpenTabRecord[];
  onSwitchToTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onReopenTab: (
    record: OpenTabRecord,
    restoredSessionId: string | null,
  ) => void;
  onForgetBackground: (recordId: string) => void;
  onRenameTab?: (tabId: string, newLabel: string) => void;
  onReorderTabs?: (tabs: Tab[]) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [now, setNow] = useState(Date.now());

  const [persistMinutes, setPersistMinutes] = useState(30);
  useEffect(() => {
    getSessionTimeoutMinutes()
      .then((minutes) => setPersistMinutes(minutes))
      .catch(() => {});
  }, []);
  const [activeSessions, setActiveSessions] = useState<ActiveSessionInfo[]>([]);
  const activeSessionsRef = useRef(activeSessions);
  activeSessionsRef.current = activeSessions;
  const [search, setSearch] = useState("");

  // Drag-to-reorder state
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const rowEls = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragStartY = useRef<number>(0);
  const didDragRef = useRef(false);

  const openTabs = tabs.filter((tab) => isConnectionTabType(tab.type));

  const openInstanceIds = new Set(
    tabs.map((t) => t.instanceId).filter(Boolean),
  );
  const backgroundTabs = backgroundTabRecords.filter(
    (r) => !openInstanceIds.has(r.id),
  );

  const q = search.trim().toLowerCase();
  const filteredOpenTabs = q
    ? openTabs.filter((tab) => {
        const displayName = tab.customLabel ?? tab.host?.name ?? tab.label;
        return (
          displayName.toLowerCase().includes(q) ||
          (tab.host?.name ?? "").toLowerCase().includes(q)
        );
      })
    : openTabs;
  const filteredBackgroundTabs = q
    ? backgroundTabs.filter((r) => {
        const host = allHosts.find((h) => h.id === String(r.hostId));
        return (host?.name ?? r.label).toLowerCase().includes(q);
      })
    : backgroundTabs;

  // Duration labels only need minute-level freshness; 1s ticks re-render the whole panel.
  usePageVisibleInterval(() => setNow(Date.now()), 15_000);

  const refresh = useCallback(async () => {
    const sessions = await getActiveSessions();
    const next = Array.isArray(sessions) ? sessions : [];
    const changed = !sessionsUnchanged(activeSessionsRef.current, next);
    if (changed) {
      activeSessionsRef.current = next;
      setActiveSessions(next);
    }
    return changed;
  }, []);

  useAdaptivePolling(refresh, {
    minIntervalMs: 5_000,
    maxIntervalMs: 30_000,
    stablePollsPerStep: 3,
  });

  const moveTab = useCallback(
    (from: string, to: string) => {
      const fromIdx = openTabs.findIndex((t) => t.id === from);
      const toIdx = openTabs.findIndex((t) => t.id === to);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
      const reordered = [...openTabs];
      reordered.splice(toIdx, 0, reordered.splice(fromIdx, 1)[0]);
      const others = tabs.filter((t) => !isConnectionTabType(t.type));
      onReorderTabs?.([...others, ...reordered]);
    },
    [openTabs, tabs, onReorderTabs],
  );
  const movesOf = (tabId: string) => {
    if (!onReorderTabs) return undefined;
    const at = openTabs.findIndex((t) => t.id === tabId);
    const to = (other?: Tab) => other && (() => moveTab(tabId, other.id));
    return { up: to(openTabs[at - 1]), down: to(openTabs[at + 1]) };
  };

  // Global pointer listeners for drag reorder
  useEffect(() => {
    if (!dragTabId) return;

    function onPointerMove(e: PointerEvent) {
      if (Math.abs(e.clientY - dragStartY.current) > 4)
        didDragRef.current = true;
      if (!didDragRef.current) return;

      // Find which row the pointer is over
      let overTabId: string | null = null;
      rowEls.current.forEach((el, id) => {
        if (id === dragTabId) return;
        const rect = el.getBoundingClientRect();
        if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
          overTabId = id;
        }
      });
      setDragOverTabId(overTabId);
    }

    function onPointerUp(e: PointerEvent) {
      if (didDragRef.current && dragTabId && onReorderTabs) {
        // Find drop target
        let targetTabId: string | null = null;
        rowEls.current.forEach((el, id) => {
          if (id === dragTabId) return;
          const rect = el.getBoundingClientRect();
          if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
            targetTabId = id;
          }
        });

        if (targetTabId) {
          moveTab(dragTabId, targetTabId);
        }
      }

      endDrag();
    }

    function endDrag() {
      setDragTabId(null);
      setDragOverTabId(null);
      setTimeout(() => {
        didDragRef.current = false;
      }, 0);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    // A touch that turns into a scroll ends here, with no drop.
    window.addEventListener("pointercancel", endDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", endDrag);
    };
  }, [dragTabId, moveTab, onReorderTabs]);

  const sessionByInstanceId = new Map(
    activeSessions.map((s) => [s.tabInstanceId, s]),
  );

  const hasAnything = openTabs.length > 0 || backgroundTabs.length > 0;

  const pluginSections = (
    <ComponentSlot
      slotId="connections.sections"
      props={{
        search: q,
        openTabData: tabs.map((tab) => tab.data ?? {}),
      }}
    />
  );

  if (!hasAnything) {
    return (
      <div className="flex flex-col flex-1">
        {pluginSections}
        <EmptyState
          icon={PlugIcon}
          title={t("connections.noConnections")}
          hint={t("connections.noConnectionsDesc")}
          className="flex-1"
        />
      </div>
    );
  }

  return (
    <TableLayout
      end={
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t("connections.search")}
        />
      }
    >
      <List
        fill
        label={t("nav.connections")}
        empty={<EmptyState title={t("connections.noSearchResults")} />}
      >
        {filteredOpenTabs.length > 0 && (
          <ListGroup
            title={t("connections.sectionOpen")}
            count={filteredOpenTabs.length}
          >
            {filteredOpenTabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              const liveSession = tab.instanceId
                ? sessionByInstanceId.get(tab.instanceId)
                : undefined;
              const tracksSession = !!getTabType(tab.type)?.commandTarget;
              const isLive = tracksSession
                ? (liveSession?.isConnected ?? false)
                : true;
              const duration = liveSession?.createdAt
                ? formatDuration(now - liveSession.createdAt)
                : formatDuration(now - tab.openedAt);

              const displayName =
                tab.customLabel ?? tab.host?.name ?? tab.label;
              const hostName = tab.host?.name;
              const isDraggingThis = dragTabId === tab.id;

              return (
                <ConnectionRow
                  key={tab.id}
                  ref={(el: HTMLDivElement | null) => {
                    if (el) rowEls.current.set(tab.id, el);
                    else rowEls.current.delete(tab.id);
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    dragStartY.current = e.clientY;
                    didDragRef.current = false;
                    setDragTabId(tab.id);
                  }}
                  style={{
                    cursor: dragTabId
                      ? isDraggingThis
                        ? "grabbing"
                        : "default"
                      : "grab",
                  }}
                  dropTarget={dragOverTabId === tab.id && !isDraggingThis}
                  isActive={isActive}
                  isLive={isLive}
                  tabType={tab.type}
                  name={displayName}
                  hostName={tab.customLabel ? hostName : undefined}
                  subLabel={
                    isLive && tracksSession
                      ? t("connections.connectedFor", { duration })
                      : isLive
                        ? t("connections.connected")
                        : t("connections.disconnected")
                  }
                  icon={tabIcon(tab.type)}
                  switchTitle={t("connections.show")}
                  closeTitle={t("common.close")}
                  onSwitch={() => {
                    if (!didDragRef.current) onSwitchToTab(tab.id);
                  }}
                  onClose={() => onCloseTab(tab.id)}
                  onMove={movesOf(tab.id)}
                  onRename={
                    onRenameTab
                      ? (newLabel) => onRenameTab(tab.id, newLabel)
                      : undefined
                  }
                  isDragging={isDraggingThis}
                />
              );
            })}
          </ListGroup>
        )}

        {filteredBackgroundTabs.length > 0 && (
          <ListGroup
            title={t("connections.sectionBackground")}
            count={filteredBackgroundTabs.length}
            actions={
              <span className="text-small text-fg-dim">
                {t("connections.backgroundDesc", { minutes: persistMinutes })}
              </span>
            }
          >
            {filteredBackgroundTabs.map((record) => {
              const host = record.hostId
                ? allHosts.find((h) => h.id === String(record.hostId))
                : undefined;
              const expiresIn = expiryRemaining(
                record.updatedAt,
                persistMinutes,
              );

              return (
                <ConnectionRow
                  key={record.id}
                  isLive={false}
                  faded
                  tabType={record.tabType}
                  name={host?.name ?? record.label}
                  subLabel={
                    expiresIn
                      ? t("connections.expiresIn", { duration: expiresIn })
                      : t("connections.expiringNow")
                  }
                  icon={tabIcon(record.tabType as TabType)}
                  onSwitch={() => {
                    const liveSession = sessionByInstanceId.get(record.id);
                    onReopenTab(record, liveSession?.sessionId ?? null);
                  }}
                  onClose={async () => {
                    const ok = await confirm({
                      title: t("connections.forgetConfirm", {
                        name: host?.name ?? record.label,
                      }),
                      confirmLabel: t("connections.forget"),
                    });
                    if (!ok) return;
                    await deleteOpenTab(record.id).catch(() => {});
                    onForgetBackground(record.id);
                  }}
                  switchTitle={t("connections.reconnect")}
                  closeTitle={t("connections.forget")}
                />
              );
            })}
          </ListGroup>
        )}
      </List>

      {/* Sections a plugin adds, such as sessions others shared with you. */}
      {pluginSections}
    </TableLayout>
  );
}
