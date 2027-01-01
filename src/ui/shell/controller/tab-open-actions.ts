import { createRef } from "react";
import type { TFunction } from "i18next";
import type { Host, Tab, TabType } from "@/types/ui-types";
import { addOpenTab } from "@/api/open-tabs-api";
import { createId } from "@/lib/create-id";
import { rememberLastHost } from "@/lib/device-extras";
import {
  requestFromLegacyEvent,
  requestManage,
} from "@/manage/manage-requests";
import { resolveHostTabType } from "@/registry/host-connection-tabs";
import {
  getTabType,
  isPersistentTabType,
  isSessionTabType,
} from "@/registry/tab-registry";
import { railItemLabel } from "@/sidebar/rail-items";
import { HOST_USED_EVENT } from "@/sidebar/use-smart-folders";
import type { TabsStore } from "./tabs-state";
import type {
  MultiInstanceOptions,
  OpenTabOptions,
  RestoreTarget,
} from "./types";

/** The ref a session fills with its handle. */
export function sessionRef(type: TabType): Tab["terminalRef"] {
  return isSessionTabType(type) ? createRef() : undefined;
}

/** A saved name that is not the host's own, numbered or not, was typed. */
export function customName(
  label: string | undefined,
  hostName: string,
): string | undefined {
  if (!label || label === hostName || /^.+ \(\d+\)$/.test(label)) return;
  return label;
}

/** The open tab a second open of the same thing goes to. */
function reusableTab(
  tabs: Tab[],
  host: Host,
  type: TabType,
  data: Record<string, unknown> | undefined,
): Tab | undefined {
  const reuseByHost = getTabType(type)?.reuseByHost;
  const dataKey = JSON.stringify(data ?? null);
  return tabs.find(
    (tab) =>
      tab.type === type &&
      tab.host?.id === host.id &&
      (reuseByHost || JSON.stringify(tab.data ?? null) === dataKey),
  );
}

/** Profile, admin and plugins are pages of the one Settings tab now. */
function settingsSection(
  type: TabType,
  data: Record<string, unknown> | undefined,
): string | undefined {
  if (type === "plugins") return "plugins";
  if (type !== "user-profile" && type !== "admin-settings") return;
  if (typeof data?.section === "string") return data.section;
  return type === "admin-settings" ? "admin-general" : "account";
}

/** Asking for a settings page again still goes there after moving away. */
function withReveal(
  type: TabType,
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (type !== "settings" || !data?.section || data.revealAt !== undefined) {
    return data;
  }
  return { ...data, revealAt: Date.now() };
}

/** Records the tab on the server, so it can come back after a reload. */
function saveOpened(
  instanceId: string,
  type: TabType,
  label: string,
  hostId: number | null,
): void {
  if (!isPersistentTabType(type)) return;
  addOpenTab({
    id: instanceId,
    tabType: type,
    hostId,
    label,
    tabOrder: 0,
  }).catch(() => {});
}

export function createOpenActions(
  store: TabsStore,
  t: TFunction,
  onRetry: (tabId: string) => void,
) {
  /** Goes to the tab already open for this, if there is one. */
  function showExisting(
    host: Host,
    type: TabType,
    options: OpenTabOptions | undefined,
  ): string | undefined {
    if (options?.forceNewTab) return;
    const existing = reusableTab(store.get().tabs, host, type, options?.data);
    if (!existing) return;
    if (getTabType(type)?.reuseByHost && options?.data !== undefined) {
      const patch = { data: options.data };
      store.dispatch({ type: "patch", id: existing.id, patch });
    }
    if (!options?.background) {
      store.dispatch({ type: "show", id: existing.id, now: Date.now() });
    }
    return existing.id;
  }

  function openTab(
    host: Host,
    type: TabType,
    restore?: RestoreTarget,
    options?: OpenTabOptions,
  ): string {
    if (!restore) {
      rememberLastHost(host.id);
      const existing = showExisting(host, type, options);
      if (existing) return existing;
      if (host.id) {
        window.dispatchEvent(
          new CustomEvent(HOST_USED_EVENT, { detail: { hostId: host.id } }),
        );
      }
    }
    const instanceId = restore?.instanceId ?? createId();
    // Unique per open; a timestamp collides when a workspace opens several
    // tabs in the same millisecond.
    const id = `${type}-${createId()}`;
    store.dispatch({
      type: "open",
      tab: {
        id,
        instanceId,
        type,
        host,
        openedAt: Date.now(),
        terminalRef: sessionRef(type),
        restoredSessionId: restore?.restoredSessionId ?? null,
        data: options?.data,
        group: restore?.group,
      },
      naming: {
        by: "host",
        name: host.name,
        label: options?.label,
        custom: customName(restore?.savedLabel, host.name),
      },
      now: Date.now(),
      background: options?.background,
    });
    const opened = store.get().tabs.find((tab) => tab.id === id);
    saveOpened(instanceId, type, opened?.label ?? host.name, parseInt(host.id));
    return id;
  }

  function connectHost(
    host: Host,
    preferredType?: TabType,
    options?: OpenTabOptions,
  ): void {
    // A host with no way to connect still has its overview to show.
    const type = resolveHostTabType(host, preferredType) ?? "host-overview";
    const before = store.get().tabs;
    const id = openTab(host, type, undefined, options);
    if (!options?.retry || !before.some((tab) => tab.id === id)) return;
    // The session reads the host from its tab, so that comes first.
    store.dispatch({ type: "patch", id, patch: { host } });
    onRetry(id);
  }

  /** A tab type that opens a fresh tab every time (a local shell). */
  function openMultiInstanceTab(
    type: TabType,
    options?: MultiInstanceOptions,
  ): string {
    const instanceId = createId();
    const id = `${type}-${instanceId}`;
    const titleKey = getTabType(type)?.titleKey;
    const title = options?.label ?? (titleKey ? t(titleKey) : type);
    store.dispatch({
      type: "open",
      tab: {
        id,
        instanceId,
        type,
        openedAt: Date.now(),
        ...(options?.host ? { host: options.host } : {}),
        ...(options?.data !== undefined ? { data: options.data } : {}),
      },
      naming: { by: "type", title, label: options?.label },
      now: Date.now(),
      background: options?.background,
    });
    return id;
  }

  /** A plugin tab names itself, and promoted panels use the rail's label. */
  function pageLabel(type: TabType): string {
    if (type === "settings") return t("nav.settings");
    const titleKey = getTabType(type)?.titleKey;
    return titleKey ? t(titleKey) : railItemLabel(type, t);
  }

  /** `host` optionally preselects a host for a singleton plugin tab. */
  function openSingletonTab(
    type: TabType,
    pendingEvent?: string,
    host?: Host,
    data?: Record<string, unknown>,
    tabLabel?: string,
    background?: boolean,
  ): string | undefined {
    // A local shell is never a singleton: each open is its own session.
    if (getTabType(type)?.multiInstance) {
      return openMultiInstanceTab(type, {
        host,
        data,
        label: tabLabel,
        background,
      });
    }
    // The old Manage tab is gone: its requests open their own pages.
    if (type === "host-manager") {
      const request = pendingEvent
        ? requestFromLegacyEvent(pendingEvent)
        : null;
      if (!request) {
        return openSingletonTab(
          "hosts",
          undefined,
          undefined,
          undefined,
          undefined,
          background,
        );
      }
      requestManage(request);
      return undefined;
    }
    const section = settingsSection(type, data);
    if (section) {
      return openSingletonTab(
        "settings",
        undefined,
        undefined,
        { section },
        type === "plugins" ? undefined : tabLabel,
        background,
      );
    }
    const pageData = withReveal(type, data);
    const label = tabLabel ?? pageLabel(type);
    store.dispatch({
      type: "open",
      tab: {
        id: type,
        instanceId: type,
        type,
        openedAt: Date.now(),
        ...(host ? { host } : {}),
        ...(pageData !== undefined ? { data: pageData } : {}),
      },
      naming: { by: "title", title: label },
      now: Date.now(),
      background,
    });
    saveOpened(type, type, label, null);
    return type;
  }

  return { openTab, connectHost, openMultiInstanceTab, openSingletonTab };
}
