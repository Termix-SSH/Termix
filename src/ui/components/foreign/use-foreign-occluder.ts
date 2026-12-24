import { assignRef } from "@/lib/assign-ref";
import {
  type Ref,
  type RefCallback,
  useRef,
  useEffect,
  useCallback,
} from "react";
import { getForeignRuntime } from "@/components/foreign/foreign-runtime";

/**
 * For menus, popovers and drag previews: while the element is on screen,
 * other plugins' views under it are hidden, since the shell draws them over
 * this frame. Does nothing in the page.
 */
export function useForeignOccluder<T extends Element>(
  forwarded?: Ref<T>,
): RefCallback<T> {
  const stop = useRef<(() => void) | null>(null);
  const forwardedRef = useRef(forwarded);
  forwardedRef.current = forwarded;
  useEffect(
    () => () => {
      stop.current?.();
      stop.current = null;
    },
    [],
  );
  return useCallback((node: T | null) => {
    stop.current?.();
    stop.current = null;
    const runtime = getForeignRuntime();
    if (node && runtime) stop.current = runtime.addOccluder(node);
    assignRef(forwardedRef.current, node);
  }, []);
}
