import { useToolDrag } from "./tool-drag";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { ToolTab, NavRow } from "@/components/frame-kit";
import { Pane, ToolRow } from "@/components/pane";
import {
  CodeSquareIcon,
  CopyIcon,
  DashboardIcon,
  KebabHorizontalIcon,
  PencilIcon,
  SyncIcon,
} from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import {
  hostActionsFor,
  runHostAction,
  useHostActions,
  type HostActionDef,
} from "@/sidebar/host-contributions";
import { canOpenHostEditor } from "@/hosts/editor/host-permissions";
import { useShellController } from "../controller/ShellControllerProvider";
import { SplitLayoutMenu } from "../split/SplitLayoutMenu";
import {
  companionApplies,
  toggleCompanion,
  useCompanionDefs,
} from "../terminal-side-list";
import { ActionSlot, ComponentSlot } from "../ActionSlot";
import { frontTab } from "./open-page";

const order = ["terminal", "files", "docker", "host-metrics", "tunnel"];
export function HostTools({ side }: { side: boolean }) {
  const { t } = useTranslation();
  const { tabs, split, hosts, callbacks } = useShellController();
  const all = useHostActions();
  const lists = useCompanionDefs();
  const active = frontTab(tabs.list, tabs.activeId);
  const host = active?.host;
  const drag = useToolDrag(tabs.list);
  const openTool = (type?: string) =>
    active?.type === type
      ? active
      : tabs.list.find((tab) => tab.host?.id === host?.id && tab.type === type);
  if (!active || !host) return null;
  const actions = hostActionsFor(all, host);
  // A plugin session on a made up host (a serial port) has no host tools.
  const hostTab =
    active.type === "host-overview" ||
    actions.some((a) => a.tabType === active.type) ||
    hosts.list.some((h) => h.id === host.id);
  if (!hostTab) return null;
  const select = (action: HostActionDef) => {
    const open = openTool(action.tabType);
    if (open) tabs.setActive(open.id);
    else runHostAction(action, host, callbacks);
  };
  const primary = order.flatMap((type) =>
    actions.filter((a) => a.tabType === type),
  );
  const others = actions.filter((a) => !primary.includes(a));
  const hostTabs = tabs.list.filter((tab) => tab.host?.id === host.id);
  const tools = (
    <>
      <div
        role={side ? undefined : "tablist"}
        aria-label={side ? undefined : t("frame.tools")}
        className="contents"
      >
        <ToolTab
          {...drag(openTool("host-overview"))}
          plain={side}
          className={side ? "h-row" : undefined}
          active={active.type === "host-overview"}
          icon={<DashboardIcon />}
          onClick={() => tabs.open(host, "host-overview")}
        >
          {t("frame.overview")}
        </ToolTab>
        {primary.map((action) => (
          <div key={action.id} className={side ? "flex flex-col" : "contents"}>
            <ToolTab
              {...drag(openTool(action.tabType))}
              plain={side}
              className={side ? "h-row" : undefined}
              icon={<action.icon />}
              active={active.type === action.tabType}
              onClick={() => select(action)}
            >
              {t(action.titleKey)}
            </ToolTab>
            {side &&
              tabs.list
                .filter(
                  (tab) =>
                    tab.type === action.tabType && tab.host?.id === host.id,
                )
                .map((tab) => (
                  <NavRow
                    {...drag(tab)}
                    key={tab.id}
                    depth={1}
                    selected={active.id === tab.id}
                    label={tab.customLabel ?? tab.label}
                    onClick={() => tabs.setActive(tab.id)}
                  />
                ))}
          </div>
        ))}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {side ? (
            <NavRow
              icon={<KebabHorizontalIcon />}
              label={t("frame.moreTools")}
            />
          ) : (
            <button aria-label={t("frame.moreTools")} className="px-2">
              <KebabHorizontalIcon />
            </button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {others.map((action) => {
            const items = action.items?.(host) ?? [];
            const label = action.label?.(host) ?? t(action.titleKey);
            if (items.length > 1)
              return (
                <DropdownMenuSub key={action.id}>
                  <DropdownMenuSubTrigger>
                    <action.icon />
                    {label}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {items.map((item) => (
                      <DropdownMenuItem
                        key={item.id}
                        onSelect={() => item.run(host, callbacks)}
                      >
                        {item.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              );
            return (
              <DropdownMenuItem
                key={action.id}
                onSelect={() =>
                  items.length ? items[0].run(host, callbacks) : select(action)
                }
              >
                <action.icon />
                {label}
              </DropdownMenuItem>
            );
          })}
          {hostTabs.length > 1 && (
            <>
              {others.length > 0 && <DropdownMenuSeparator />}
              {hostTabs.map((tab) => (
                <DropdownMenuItem
                  key={tab.id}
                  onSelect={() => tabs.setActive(tab.id)}
                >
                  {tab.customLabel ?? tab.label}
                </DropdownMenuItem>
              ))}
            </>
          )}
          {(others.length > 0 || hostTabs.length > 1) && (
            <DropdownMenuSeparator />
          )}
          <DropdownMenuItem
            onSelect={() =>
              tabs.connectHost(host, active.type, { forceNewTab: true })
            }
          >
            <CopyIcon />
            {t("frame.duplicateTab")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => tabs.refresh(active.id)}>
            <SyncIcon />
            {t("frame.reconnect")}
          </DropdownMenuItem>
          <ActionSlot
            slotId="tab.menu"
            when={{ tab: active, handle: tabs.handleFor(active.id) }}
            context={() => [tabs.handleFor(active.id), active]}
            renderItem={(item, invoke) =>
              // Duplicate tab is above for every tool.
              item.actionId === "terminal.duplicateTab" ? null : (
                <DropdownMenuItem onSelect={invoke}>
                  {item.icon && <item.icon />}
                  {t(item.titleKey)}
                </DropdownMenuItem>
              )
            }
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <div
        className={
          side
            ? "flex h-tool-row items-center px-1"
            : "ml-auto flex h-full items-center"
        }
      >
        <ActionSlot
          slotId="tab.inline"
          hideLabels
          when={{ tab: active, handle: tabs.handleFor(active.id) }}
          context={() => [tabs.handleFor(active.id), active]}
        />
        {active.type === "terminal" && (
          <ComponentSlot
            slotId="terminal.tools"
            props={{
              targetTab: active,
              lists: lists
                .filter((def) => companionApplies(def, active))
                .map((def) => ({
                  id: def.id,
                  label: def.titleKey ? t(def.titleKey) : def.id,
                  open: () => toggleCompanion(active, def.id),
                })),
              onSplit: split.activeFull
                ? undefined
                : () =>
                    split.handleAction({ kind: "splitActive", edge: "right" }),
            }}
          />
        )}
        <SplitLayoutMenu
          activeIsSplit={!!split.active}
          canAddPane={!split.activeFull}
          onSplit={(edge) => split.handleAction({ kind: "splitActive", edge })}
          onPreset={(presetId) =>
            split.handleAction({ kind: "preset", presetId })
          }
        />
        <IconButton
          label={t("frame.snippets")}
          onClick={() =>
            active.type === "terminal"
              ? toggleCompanion(active, "snippets.snippets")
              : callbacks.openRailView("snippets")
          }
        >
          <CodeSquareIcon />
        </IconButton>
        {canOpenHostEditor(host) && (
          <IconButton
            label={t("hosts.editHostAction")}
            onClick={() => hosts.edit(host)}
          >
            <PencilIcon />
          </IconButton>
        )}
      </div>
    </>
  );
  return side ? (
    <Pane className="flex w-list shrink-0 flex-col overflow-y-auto">
      {tools}
    </Pane>
  ) : (
    <ToolRow>{tools}</ToolRow>
  );
}
