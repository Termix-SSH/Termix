import { lazyPart } from "@/lib/lazy-part";
import { useSyncExternalStore } from "react";
import { PasteIcon, PlayIcon } from "@/components/icons";
import type {
  PaletteItem,
  PanelProps,
  PluginHostRecord,
  TermixApp,
} from "@/app-api";
import type { Snippet } from "./types";
import { createSnippetsApi } from "./snippets-api";
import {
  extractSnippetInputs,
  resolveSnippetContent,
  type SnippetHostContext,
} from "../../../types/snippets/variables.js";
import {
  readStartupSnippetId,
  snippetHostSettings,
} from "../../../types/snippets/host-settings.js";
import {
  SnippetsCompanion,
  useSnippetsCompanionDefaults,
} from "./SnippetsCompanion";
import { snippetsWidget } from "./SnippetsWidget";
import { SnippetOverlay } from "./SnippetOverlay";
import { resetPrompts } from "./prompt-store";
import { fetchSnippet, loadSecrets, runInSession } from "./run-flows";
import {
  RUN_SNIPPET_ACTION,
  RunSnippetEditor,
  RunSnippetSummary,
  runSnippetBinding,
  validateRunSnippet,
} from "./keybinding";

// Screens load when first drawn.
const SelectedHostSnippets = lazyPart(() =>
  import("./SelectedHostSnippets").then((m) => m.SelectedHostSnippets),
);
const SnippetsScreen = lazyPart(() =>
  import("./SnippetsScreen").then((m) => m.SnippetsScreen),
);
const AdminUserSnippets = lazyPart(() =>
  import("./AdminUserSnippets").then((m) => m.AdminUserSnippets),
);
const SnippetsCard = lazyPart(() =>
  import("./SnippetsCard").then((m) => m.SnippetsCard),
);
const HostSnippetsSection = lazyPart(() =>
  import("./HostSnippetsSection").then((m) => m.HostSnippetsSection),
);
const QuickActionButtons = lazyPart(() =>
  import("./QuickActionButtons").then((m) => m.QuickActionButtons),
);
const SnippetSecretsSection = lazyPart(() =>
  import("./SnippetSecretsSection").then((m) => m.SnippetSecretsSection),
);

function hostContext(host: unknown): SnippetHostContext | null {
  if (!host || typeof host !== "object") return null;
  const record = host as Record<string, unknown>;
  return {
    ip: typeof record.ip === "string" ? record.ip : undefined,
    username: typeof record.username === "string" ? record.username : undefined,
    port:
      typeof record.port === "number" || typeof record.port === "string"
        ? record.port
        : undefined,
    name: typeof record.name === "string" ? record.name : undefined,
  };
}

export function snippetsPanelEnabled(host: object | null | undefined): boolean {
  const all = (host as { pluginSettings?: unknown } | null | undefined)
    ?.pluginSettings as
    Record<string, Record<string, unknown> | undefined> | undefined;
  return all?.snippets?.showPanel !== false;
}

export function activate(app: TermixApp): void {
  app.onDispose(resetPrompts);
  // Companion filters run synchronously, so the permission is read once here.
  let canView = true;
  void app.hasPermission("view").then((allowed) => {
    canView = allowed;
  });

  app.registerRailItem({
    id: "snippets",
    icon: PlayIcon,
    titleKey: "nav.snippets",
    permission: "view",
    // The most approachable power feature, so Simple keeps it.
    simplePreset: true,
  });

  app.registerPanel("snippets", (props: PanelProps) => (
    <SnippetsScreen {...props} />
  ));

  app.registerDashboardCard({
    id: "snippets",
    titleKey: "card.title",
    defaultPanel: "side",
    defaultHeight: 240,
    frame: "framed",
    component: SnippetsCard,
  });

  app.registerExtension("homepage.widgets", snippetsWidget);
  app.registerSettingsComponent("secrets", SnippetSecretsSection);

  // Cores before 26.10.3 have no panels beside tabs.
  if (typeof app.registerCompanion === "function") {
    app.registerCompanion("snippets", SnippetsCompanion, {
      icon: PlayIcon,
      titleKey: "nav.snippets",
      order: 60,
      tabTypes: ["terminal", "local-terminal"],
      when: (tab, host) =>
        canView &&
        (tab.type === "local-terminal" ||
          (!!host?.enableSsh && snippetsPanelEnabled(host))),
      useDefaults: useSnippetsCompanionDefaults,
    });
    app.registerAction("snippets.togglePanel", ((
      _handle: unknown,
      tab: unknown,
    ) => app.toggleCompanion(tab as never, "snippets")) as never);
    app.registerSlotContribution("tab.menu", {
      actionId: "snippets.togglePanel",
      titleKey: "companion.toggle",
      icon: PlayIcon,
      kind: "button",
      order: 9,
      when: (context) => {
        const tab = context.tab as {
          type?: string;
          host?: unknown;
          hostConfig?: unknown;
        } | null;
        return (
          tab?.type === "local-terminal" ||
          (tab?.type === "terminal" &&
            snippetsPanelEnabled((tab.host ?? tab.hostConfig) as object))
        );
      },
    });
  }

  app.registerPaletteEntry({
    id: "snippets.run",
    titleKey: "nav.snippets",
    scope: "global",
    icon: PlayIcon,
    run: async (shell) => {
      shell.openRailView("snippets");
    },
  });

  // Every snippet in the command palette, run in the terminal the user is
  // working in.
  app.registerPaletteGroup({
    id: "snippets",
    titleKey: "nav.snippets",
    order: 10,
    load: async (): Promise<PaletteItem[]> => {
      if (!(await app.hasPermission("view"))) return [];
      const snippets: Snippet[] = await createSnippetsApi(app.api)
        .list()
        .catch(() => []);
      return snippets.map((snippet) => ({
        id: String(snippet.id),
        title: snippet.name,
        description: snippet.content,
        icon: snippet.isNote ? PasteIcon : PlayIcon,
        keywords: [snippet.description ?? ""],
        needsTarget: true,
        hint: app.t(snippet.isNote ? "paletteHintPaste" : "paletteHintRun"),
        run: ({ targetTab }) => {
          if (!targetTab) return;
          void runInSession(
            app,
            snippet,
            { sessionId: targetTab.id },
            hostContext(targetTab.host),
            { announce: true },
          );
        },
      }));
    },
  });

  let selectedIds: string[] | null = null;
  const listeners = new Set<() => void>();
  function select(ids: string[] | null) {
    selectedIds = ids;
    for (const notify of listeners) notify();
  }
  const subscribe = (notify: () => void) => {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  };
  function Overlay() {
    const ids = useSyncExternalStore(subscribe, () => selectedIds);
    return (
      <>
        <SnippetOverlay />
        {ids && <SelectedHostSnippets ids={ids} close={() => select(null)} />}
      </>
    );
  }
  app.registerAction(
    "snippets.runSelected",
    (ids: string[]) => {
      if (Array.isArray(ids) && ids.length) select(ids.map(String));
    },
    { permission: "view" },
  );
  app.registerSlotContribution("hosts.selectionActions", {
    actionId: "snippets.runSelected",
    titleKey: "runSelectedButton",
    icon: PlayIcon,
  });
  // Keeps the input dialog and the confirm setting alive at the shell root.
  app.registerSlotContribution("shell.overlay", {
    actionId: "snippets.overlay",
    titleKey: "nav.snippets",
    kind: "component",
    component: Overlay as never,
  });

  app.registerKeybindingAction({
    id: RUN_SNIPPET_ACTION,
    titleKey: "keybindings.runSnippet",
    editor: RunSnippetEditor,
    summary: RunSnippetSummary,
    validate: validateRunSnippet,
    run: (action, context) => runSnippetBinding(app, action, context),
  });

  app.registerHostEditorSection({
    id: "snippets",
    group: "ssh",
    titleKey: "host.tabTitle",
    icon: PlayIcon,
    order: 15,
    defaults: true,
    component: HostSnippetsSection,
  });

  // Host Metrics shows a host's quick actions as toolbar buttons.
  const metricsToolbar = "host-metrics.toolbar"; // plugin-id-ok: shared extension point
  app.registerSlotContribution(metricsToolbar, {
    actionId: "snippets.quickActions",
    titleKey: "host.quickActionsTitle",
    kind: "component",
    component: QuickActionButtons,
  });

  // The admin "manage user" panel's Snippets tab.
  app.registerSlotContribution("admin.userTabs", {
    actionId: "snippets.adminUserTab",
    titleKey: "admin.tabTitle",
    kind: "component",
    component: AdminUserSnippets as never,
    order: 10,
  });

  // The command a terminal types when it connects to a host: the host's
  // startup snippet with its variables filled in, or null.
  app.registerAction("snippets.startupCommand", (async (
    host: PluginHostRecord | null,
    vars?: SnippetHostContext,
  ) => {
    const id = readStartupSnippetId(snippetHostSettings(host).startupSnippetId);
    if (id === null) return null;
    const snippet = await fetchSnippet(app, id);
    if (!snippet) return null;
    const secrets = await loadSecrets(app, snippet);
    if (!secrets) return null;
    return resolveSnippetContent(
      snippet.content,
      vars ?? hostContext(host),
      {},
      secrets,
    );
  }) as never);

  // For pickers in other plugins (the AI assistant's @-mentions, fleets' run
  // box).
  app.registerAction("snippets.list", (async () => {
    const snippets = await createSnippetsApi(app.api)
      .list()
      .catch(() => []);
    return snippets.map((snippet) => ({
      id: snippet.id,
      name: snippet.name,
      content: snippet.content,
      isNote: !!snippet.isNote,
    }));
  }) as never);

  // Variable handling for commands other plugins run (fleets' run box).
  app.registerAction("snippets.extractInputs", ((content: string) =>
    extractSnippetInputs(typeof content === "string" ? content : "")) as never);
}
