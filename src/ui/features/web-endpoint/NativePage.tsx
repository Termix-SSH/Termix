import { useEffect, useRef } from "react";
import { createId } from "@/lib/create-id";
import { overlayOpen } from "@/plugin-host/native-view-api";
import { embeddedViewApi } from "@/plugin-host/native-view-api";
import { embeddedViewCoordinator } from "@/plugin-host/embedded-view-coordinator";
import { PLUGIN_ID } from "./pages";

/** What the desktop app's native views can do beyond placing them. */
interface NativeControls {
  navigate?: (id: string, action: "back" | "reload") => Promise<unknown>;
  signIn?: (id: string, username: string, password: string) => Promise<unknown>;
  onLogin?: (callback: (id: string) => void) => () => void;
}

export interface NativePageHandle {
  back: () => void;
  reload: () => void;
  signIn: (username: string, password: string) => void;
}

/**
 * The desktop app's own web view, placed over this element. It has a session
 * of its own, so the page and Termix share nothing.
 */
export function NativePage({
  grant,
  hidden,
  handle,
  onFailed,
  onLogin,
}: {
  grant: string;
  hidden: boolean;
  handle: React.RefObject<NativePageHandle | null>;
  onFailed: () => void;
  onLogin: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const calls = useRef({ onFailed, onLogin });
  calls.current = { onFailed, onLogin };
  const sync = useRef<() => void>(() => {});

  useEffect(() => {
    const element = host.current;
    const view = embeddedViewApi();
    if (!element || !view) {
      calls.current.onFailed();
      return;
    }
    const controls = view as NativeControls;
    const id = createId();
    let alive = true;
    let opened = false;
    let lastBounds = "";
    let lastVisible: boolean | null = null;

    const update = () => {
      const rect = element.getBoundingClientRect();
      const bounds = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      const visible =
        !hiddenRef.current &&
        bounds.width > 0 &&
        bounds.height > 0 &&
        element.offsetParent !== null &&
        !overlayOpen(element);
      const key = JSON.stringify(bounds);
      if (!opened) {
        opened = true;
        lastBounds = key;
        lastVisible = visible;
        void Promise.resolve(
          view.open({ id, grant, pluginId: PLUGIN_ID, bounds, visible }),
        )
          .then((result) => (result as { success?: unknown })?.success === true)
          .catch(() => false)
          .then((ok) => {
            if (alive && !ok) calls.current.onFailed();
          });
        return;
      }
      if (key !== lastBounds) {
        lastBounds = key;
        void view.setBounds(id, bounds);
      }
      if (visible !== lastVisible) {
        lastVisible = visible;
        void view.setVisible(id, visible);
      }
    };

    const placed = embeddedViewCoordinator.register({ element, update });
    sync.current = placed.schedule;
    handle.current = {
      back: () => void controls.navigate?.(id, "back"),
      reload: () => void controls.navigate?.(id, "reload"),
      signIn: (username, password) =>
        void controls.signIn?.(id, username, password),
    };
    const offLogin = controls.onLogin?.((asked) => {
      if (asked === id) calls.current.onLogin();
    });

    return () => {
      alive = false;
      sync.current = () => {};
      handle.current = null;
      offLogin?.();
      placed.dispose();
      void view.close(id);
    };
  }, [grant, handle]);

  useEffect(() => {
    sync.current();
  }, [hidden]);

  return (
    <div ref={host} data-check-bg="skip" className="min-h-0 w-full flex-1" />
  );
}
