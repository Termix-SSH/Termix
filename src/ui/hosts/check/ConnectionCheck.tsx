import { useShellHosts } from "@/registry/shell-bridge";
import { lazyPart } from "@/lib/lazy-part";
import { openConnectionCheck, useOpenCheck } from "./check-request";

const ConnectionCheckDialog = lazyPart(() =>
  import("./ConnectionCheckDialog").then((m) => m.ConnectionCheckDialog),
);

/** The connection check of whichever host asked for it, once per window. */
export function ConnectionCheck() {
  const id = useOpenCheck();
  const host = useShellHosts().hosts.find((item) => item.id === id);
  if (!host) return null;
  return (
    <ConnectionCheckDialog
      key={host.id}
      host={host}
      onClose={() => openConnectionCheck(null)}
    />
  );
}
