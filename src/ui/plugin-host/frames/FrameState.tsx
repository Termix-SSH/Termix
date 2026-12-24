import { lazy, Suspense, useEffect, useRef } from "react";
import { useOptionalShellController } from "@/shell/controller/ShellControllerProvider";
import { setTerminalReveal } from "@/features/ssh-terminal/session-registry";
import { usePluginStore } from "../plugin-store";

const FrameStateSync = lazy(() =>
  import("./FrameStateSync").then((m) => ({ default: m.FrameStateSync })),
);

/**
 * Mounted once inside the shell. Plugins in frames get a copy of its state;
 * with none on, that code is never loaded.
 */
export function FrameState() {
  const store = usePluginStore();
  const framed = [...store.records.values()].some(
    (record) => record.summary.frontendIsolation === "frame",
  );
  const tabs = useOptionalShellController()?.tabs;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  useEffect(() => {
    setTerminalReveal((id) => {
      const current = tabsRef.current;
      if (current?.list.some((tab) => tab.id === id || tab.instanceId === id))
        current.setActive(id);
    });
    return () => setTerminalReveal(null);
  }, []);
  if (!framed) return null;
  return (
    <Suspense fallback={null}>
      <FrameStateSync />
    </Suspense>
  );
}
