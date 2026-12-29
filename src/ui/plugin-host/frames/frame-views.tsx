import type { FrameFit } from "@/plugin-host/frames/slot-fit";
import { useEffect, useMemo, type ComponentType } from "react";
import { isWireComponent, type WireComponent } from "@/plugin-frame/protocol";
import { mayCallHandle } from "./frame-grants";
import { FramedView, SlotFramedView } from "./framed-view";
import { setFrameMeta } from "./frame-meta";
import { setTabHandleOwner } from "./tab-handle-owners";

export type AsyncFn = (...args: unknown[]) => Promise<unknown>;

const views = new Map<string, ComponentType<Record<string, unknown>>>();

/**
 * One component per plugin, key and fit, so re-registering never remounts.
 * A fit of `{ slot }` follows what that slot's owner declares.
 */
export function framed(
  pluginId: string,
  ref: unknown,
  fit: FrameFit | { slot: string },
  adapt?: (props: Record<string, unknown>) => Record<string, unknown>,
  variant = "",
): ComponentType<Record<string, unknown>> | undefined {
  if (!isWireComponent(ref)) return undefined;
  const key = (ref as WireComponent).$component;
  const fitKey = typeof fit === "string" ? fit : `slot:${fit.slot}`;
  const id = `${pluginId}\u0000${key}\u0000${fitKey}\u0000${variant}`;
  let view = views.get(id);
  if (!view) {
    view =
      typeof fit === "string"
        ? function Framed(props: Record<string, unknown>) {
            const sent = useFrameHandle(pluginId, props);
            return (
              <FramedView
                pluginId={pluginId}
                frameKey={key}
                how={fit}
                // A rail panel lies on the sidebar; a dashboard card lets the
                // layout's card color show.
                transparent={variant === "panel" || variant === "card"}
                onSidebar={variant === "panel"}
                adapt={adapt}
                props={sent}
              />
            );
          }
        : function Framed(props: Record<string, unknown>) {
            const sent = useFrameHandle(pluginId, props);
            return (
              <SlotFramedView
                pluginId={pluginId}
                frameKey={key}
                slotId={fit.slot}
                adapt={adapt}
                props={sent}
              />
            );
          };
    view.displayName = `Framed(${pluginId}:${key})`;
    setFrameMeta(view, { pluginId, frameKey: key, adapt });
    views.set(id, view);
  }
  return view;
}

function assignHandle(ref: unknown, value: unknown): void {
  if (typeof ref === "function") (ref as (value: unknown) => void)(value);
  else if (ref && typeof ref === "object" && "current" in ref) {
    (ref as { current: unknown }).current = value;
  }
}

/**
 * A ref can't reach a frame, so a view that hands back a handle (a session
 * tab) gets __setHandle instead. What it sends is the frame's handle, with
 * async methods, and goes away with the view.
 */
export function useFrameHandle(
  pluginId: string,
  props: Record<string, unknown>,
): Record<string, unknown> {
  const handleRef = props.handleRef;
  const setHandle = useMemo(
    () =>
      handleRef
        ? (value: unknown) => {
            const handle = value && typeof value === "object" ? value : null;
            if (handle) setTabHandleOwner(handle, pluginId);
            assignHandle(handleRef, handle);
          }
        : undefined,
    [handleRef, pluginId],
  );
  useEffect(
    () => () => {
      if (handleRef) assignHandle(handleRef, null);
    },
    [handleRef],
  );
  return useMemo(() => {
    if (!setHandle) return props;
    const { handleRef: _ref, ...rest } = props;
    void _ref;
    return { ...rest, __setHandle: setHandle };
  }, [props, setHandle]);
}

/** Things a frame can't be handed: refs, DOM nodes, React children. */
export function plainProps(
  props: Record<string, unknown>,
): Record<string, unknown> {
  const { handleRef, children, ...rest } = props;
  void handleRef;
  void children;
  // A standalone view's query can't be cloned; the frame rebuilds it.
  if (rest.params instanceof URLSearchParams) {
    const { params, ...others } = rest;
    return { ...others, __params: params.toString() };
  }
  return rest;
}

export function companionProps(pluginId: string) {
  return (props: Record<string, unknown>) => {
    const { getHandle, ...rest } = plainProps(props);
    return {
      ...rest,
      // The frame turns this back into getHandle(), with async methods.
      handleCall: (method: unknown, ...args: unknown[]) => {
        if (!mayCallHandle(pluginId, method)) {
          throw new Error("Not allowed on this tab");
        }
        const handle = (getHandle as (() => unknown) | undefined)?.() as
          Record<string, unknown> | null | undefined;
        const fn = handle?.[method as string];
        return typeof fn === "function"
          ? (fn as (...a: unknown[]) => unknown).apply(handle, args)
          : undefined;
      },
    };
  };
}

/** A host editor section sends a patch function; it runs on the latest form. */
export function hostSectionProps(props: Record<string, unknown>) {
  const rest = plainProps(props);
  const form = rest.form as Record<string, unknown> | undefined;
  const updateForm = rest.updateForm as
    | ((
        patch: (form: Record<string, unknown>) => Record<string, unknown>,
      ) => void)
    | undefined;
  return {
    ...rest,
    updateForm: async (patch: unknown) => {
      if (typeof patch !== "function" || !updateForm || !form) return;
      const next = (await (patch as AsyncFn)(form)) as Record<string, unknown>;
      if (!next || typeof next !== "object") return;
      const changed: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(next)) {
        if (form[name] !== value) changed[name] = value;
      }
      updateForm((latest) => ({ ...latest, ...changed }));
    },
  };
}
