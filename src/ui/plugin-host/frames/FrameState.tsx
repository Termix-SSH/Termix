import { lazy, Suspense, useEffect } from "react";
import { useShellReader } from "@/shell/controller/shell-context";
import { setTerminalReveal } from "@/features/ssh-terminal/session-registry";
import { usePluginStore } from "@/registry/plugin-store";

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
  const readShell = useShellReader();
  useEffect(() => {
    setTerminalReveal((id) => {
      const current = readShell()?.tabs;
      if (current?.list.some((tab) => tab.id === id || tab.instanceId === id))
        current.setActive(id);
    });
    return () => setTerminalReveal(null);
  }, [readShell]);
  if (!framed) return null;
  return (
    <Suspense fallback={null}>
      <FrameStateSync />
    </Suspense>
  );
}
