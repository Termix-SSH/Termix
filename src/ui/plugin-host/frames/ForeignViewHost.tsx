import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import { createPortal } from "react-dom";
import { useActionSlot } from "@/hooks/use-action-slot";
import { useExtensions } from "@/registry/extension-registry";
import { usePluginComponent } from "../component-registry";
import { shell, shellHost } from "@/registry/shell-bridge";
import { HostTabEmbed } from "@/shell/HostTabEmbed";
import { getTabType } from "@/registry/tab-registry";
import { hostActionsFor, listHostActions } from "@/registry/host-contributions";
import { getSharedState, onSharedStateChange } from "./frame-state";

import { PluginFrameView } from "./PluginFrameView";
import { frameMetaOf } from "./frame-meta";
import { foreignAnchorOf, shellScrollBoxOf } from "./foreign-anchors";
import { GrantedWebView } from "./granted-web-view";
import { resolveSlotFit } from "./slot-fit";
import {
  componentItems,
  tabItems,
  extensionItems,
  slotItems,
  type BuiltList,
} from "./foreign-items";
import {
  type ForeignList,
  type ForeignView,
  type Consumer,
  emitChange,
  scopedHost,
  scopeHostProps,
  measure,
  applyLayer,
  applyView,
  startLoop,
  subscribeForeign,
  consumers,
  getForeignVersion,
} from "@/plugin-host/frames/foreign-views";

// Lists: run the shell's own hooks for each and send the parts.

function sendItems(consumer: Consumer, list: ForeignList, built: BuiltList) {
  const { items, entries, actions, strings } = built;
  list.items = entries;
  list.actions = actions;
  // A view whose part went away goes with it.
  let removed = false;
  for (const [id, view] of consumer.views) {
    if (view.listId === list.listId && !entries.has(view.itemKey)) {
      consumer.views.delete(id);
      removed = true;
    }
  }
  if (removed) emitChange();
  const payload = { listId: list.listId, items, strings };
  let json = "";
  try {
    json = JSON.stringify(payload);
  } catch {
    json = String(Math.random());
  }
  if (json === list.last) return;
  list.last = json;
  consumer.emit("foreign.items", payload);
}

function withHost(
  context: Record<string, unknown>,
  pluginId: string,
): Record<string, unknown> {
  if (context.hostId === undefined) return context;
  const host = scopedHost(context.hostId, pluginId);
  return host ? { ...context, host } : context;
}

const SlotRunner = memo(function SlotRunner({
  consumer,
  list,
}: {
  consumer: Consumer;
  list: ForeignList;
}) {
  const context = useMemo(
    () => withHost(list.context, consumer.pluginId),
    [list.context, consumer.pluginId],
  );
  const contributions = useActionSlot(list.id, context);
  useEffect(() => {
    sendItems(
      consumer,
      list,
      slotItems(contributions, resolveSlotFit(list.id)),
    );
  }, [consumer, list, contributions]);
  return null;
});

const ExtensionRunner = memo(function ExtensionRunner({
  consumer,
  list,
}: {
  consumer: Consumer;
  list: ForeignList;
}) {
  const extensions = useExtensions(list.id);
  useEffect(() => {
    // The consumer reads its own items in its frame.
    sendItems(consumer, list, extensionItems(extensions, consumer.pluginId));
  }, [consumer, list, extensions]);
  return null;
});

const ComponentRunner = memo(function ComponentRunner({
  consumer,
  list,
}: {
  consumer: Consumer;
  list: ForeignList;
}) {
  const component = usePluginComponent(list.id);
  useEffect(() => {
    sendItems(consumer, list, componentItems(list.id, component));
  }, [consumer, list, component]);
  return null;
});

const embeddedTabs = new Map<string, ComponentType<Record<string, unknown>>>();

/**
 * A host's tab drawn in the shell for a frame that embeds it (a host page),
 * only while one of the host's actions opens that tab type.
 */
function embeddedTab(
  type: string,
  hostId: unknown,
): ComponentType<Record<string, unknown>> {
  const key = `${type}\u0000${String(hostId)}`;
  let component = embeddedTabs.get(key);
  if (!component) {
    const Embedded = ({ isVisible }: Record<string, unknown>) => {
      const host = shellHost(hostId as string | number | undefined);
      if (!host) return null;
      const allowed = hostActionsFor(listHostActions(), host).some(
        (action) => action.tabType === type,
      );
      if (!allowed) return null;
      return (
        <HostTabEmbed
          host={host}
          type={type}
          isVisible={isVisible !== false}
          shell={shell}
        />
      );
    };
    Embedded.displayName = `EmbeddedTab(${type})`;
    component = Embedded;
    embeddedTabs.set(key, component);
  }
  return component;
}

const TabRunner = memo(function TabRunner({
  consumer,
  list,
}: {
  consumer: Consumer;
  list: ForeignList;
}) {
  const hostId = list.context.hostId;
  useEffect(() => {
    const owner = getTabType(list.id)?.pluginId ?? "";
    sendItems(consumer, list, tabItems(owner, embeddedTab(list.id, hostId)));
  }, [consumer, list, hostId]);
  return null;
});

// The layer.

function container(): HTMLElement {
  let node = document.getElementById("termix-foreign-views");
  if (!node) {
    node = document.createElement("div");
    node.id = "termix-foreign-views";
    document.body.appendChild(node);
  }
  return node;
}

function ForeignViewBox({
  consumer,
  view,
}: {
  consumer: Consumer;
  view: ForeignView;
}) {
  // A framed part says when it painted; anything else is ready once mounted.
  const item = consumer.lists.get(view.listId)?.items.get(view.itemKey);
  const readyOnMount = !!view.web || (!!item && !frameMetaOf(item.component));
  useEffect(() => {
    if (readyOnMount) consumer.emit("foreign.shown", { id: view.id });
  }, [consumer, view.id, readyOnMount]);
  if (view.web) return <WebViewBox consumer={consumer} view={view} />;
  return <PartViewBox consumer={consumer} view={view} />;
}

function WebViewBox({
  consumer,
  view,
}: {
  consumer: Consumer;
  view: ForeignView;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current;
    view.el = node;
    applyView(consumer, view);
    return () => {
      if (view.el === node) view.el = null;
    };
  }, [consumer, view]);
  return (
    <div
      ref={box}
      data-foreign-view={consumer.pluginId}
      data-foreign-id={view.id}
      style={{
        position: "absolute",
        visibility: "hidden",
        display: "flex",
        overflow: "hidden",
      }}
    >
      <GrantedWebView
        pluginId={consumer.pluginId}
        grant={view.web!}
        placement={() => view.place ?? null}
      />
    </div>
  );
}

function PartViewBox({
  consumer,
  view,
}: {
  consumer: Consumer;
  view: ForeignView;
}) {
  const item = consumer.lists.get(view.listId)?.items.get(view.itemKey);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current;
    view.el = node;
    applyView(consumer, view);
    return () => {
      if (view.el === node) view.el = null;
    };
  }, [consumer, view]);

  const hosts = useSyncExternalStore(
    onSharedStateChange,
    () => getSharedState().shellHosts,
  );
  // view.props is replaced, never changed in place.
  const props = useMemo(
    () => (item ? scopeHostProps(view.props, item.pluginId, hosts) : {}),
    [item, view.props, hosts],
  );

  if (!item) return null;
  const meta = frameMetaOf(item.component);
  const onFrameEvent = (name: string, data: unknown) => {
    if (name === "size") {
      consumer.emit("foreign.size", { id: view.id, size: data });
    } else if (name === "shown") {
      consumer.emit("foreign.shown", { id: view.id });
    } else if (name === "drawn") {
      view.drawn = (data as { drawn?: unknown } | null)?.drawn === true;
      applyView(consumer, view);
    } else if (name === "focusOut") {
      const dir = (data as { dir?: unknown } | null)?.dir;
      consumer.emit("foreign.focusOut", {
        id: view.id,
        dir: dir === "prev" ? "prev" : "next",
      });
    } else if (name === "wheel") {
      const { dx, dy } = (data ?? {}) as { dx?: unknown; dy?: unknown };
      if (typeof dx !== "number" || typeof dy !== "number") return;
      const clamp = (n: number) => Math.max(-5000, Math.min(5000, n));
      // The shell scrolls this page, so the shell takes the wheel too.
      const scroller = shellScrollBoxOf(consumer.iframe);
      if (scroller) {
        scroller.scrollBy({ left: clamp(dx), top: clamp(dy) });
        return;
      }
      consumer.emit("foreign.wheel", {
        id: view.id,
        dx: clamp(dx),
        dy: clamp(dy),
      });
    }
  };
  const Component = item.component;
  return (
    <div
      ref={box}
      data-foreign-view={item.pluginId}
      data-foreign-id={view.id}
      style={{
        position: "absolute",
        visibility: "hidden",
        display: "flex",
        overflow: "hidden",
      }}
    >
      {meta ? (
        <PluginFrameView
          pluginId={meta.pluginId}
          frameKey={meta.frameKey}
          fit={item.fit}
          edge
          props={meta.adapt ? meta.adapt(props) : props}
          onFrameEvent={onFrameEvent}
          controlRef={(control) => {
            view.control = control;
          }}
        />
      ) : (
        <div className="flex min-h-0 w-full flex-1 flex-col">
          <Component {...props} />
        </div>
      )}
    </div>
  );
}

function Layer({ consumer }: { consumer: Consumer }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    consumer.layer = node;
    consumer.dirty = true;
    consumer.ticks = 0;
    measure(consumer);
    applyLayer(consumer);
    startLoop();
    return () => {
      if (consumer.layer === node) consumer.layer = null;
    };
  }, [consumer]);
  return (
    <div
      ref={ref}
      data-foreign-layer={consumer.pluginId}
      style={
        consumer.anchored
          ? {
              position: "absolute",
              inset: 0,
              overflow: "hidden",
              display: "none",
              zIndex: 1,
            }
          : { position: "fixed", overflow: "hidden", display: "none" }
      }
    >
      {[...consumer.views.values()].map((view) => (
        <ForeignViewBox
          key={`${view.id}\u0000${view.listId}\u0000${view.itemKey}`}
          consumer={consumer}
          view={view}
        />
      ))}
    </div>
  );
}

/** Runs the lists and draws the layers. Mounted once, beside DataWatchHost. */
export function ForeignViewHost() {
  useSyncExternalStore(subscribeForeign, getForeignVersion, getForeignVersion);
  const list = [...consumers.values()];
  useEffect(() => {
    startLoop();
  });
  return (
    <>
      {list.flatMap((consumer) =>
        [...consumer.lists.values()].map((entry) => {
          const key = `${consumer.owner}\u0000${entry.listId}`;
          if (entry.kind === "slot") {
            return <SlotRunner key={key} consumer={consumer} list={entry} />;
          }
          if (entry.kind === "extension") {
            return (
              <ExtensionRunner key={key} consumer={consumer} list={entry} />
            );
          }
          if (entry.kind === "tab") {
            return <TabRunner key={key} consumer={consumer} list={entry} />;
          }
          return <ComponentRunner key={key} consumer={consumer} list={entry} />;
        }),
      )}
      {list.some((consumer) => consumer.views.size > 0 && !consumer.anchored) &&
        createPortal(
          list
            .filter((consumer) => consumer.views.size > 0 && !consumer.anchored)
            .map((consumer) => (
              <Layer key={consumer.owner} consumer={consumer} />
            )),
          container(),
        )}
      {list
        .filter((consumer) => consumer.views.size > 0 && consumer.anchored)
        .map((consumer) => {
          const anchor = foreignAnchorOf(consumer.iframe);
          return anchor
            ? createPortal(
                <Layer key={consumer.owner} consumer={consumer} />,
                anchor,
                consumer.owner,
              )
            : null;
        })}
    </>
  );
}
