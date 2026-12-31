import { useEffect, useRef, useState } from "react";
import { getWebTarget } from "./api";
import { getLocalWebTarget } from "./c2s-local-api";
import type { WebScheme } from "./web-open";
import type { TunnelPlace } from "./tunnel-model";

/**
 * What each connected forward speaks, asked once per connection. A tunnel
 * that is not a web port, or is down, has no entry.
 */
export function useWebSchemes(
  connected: { key: string; place: TunnelPlace }[],
): Record<string, WebScheme> {
  const [schemes, setSchemes] = useState<Record<string, WebScheme>>({});
  const asked = useRef(new Set<string>());
  const wanted = JSON.stringify(connected.map((row) => [row.place, row.key]));

  useEffect(() => {
    const rows = JSON.parse(wanted) as [TunnelPlace, string][];
    const keys = new Set(rows.map(([, key]) => key));
    for (const key of [...asked.current]) {
      if (keys.has(key)) continue;
      asked.current.delete(key);
      setSchemes((now) => {
        const next = { ...now };
        delete next[key];
        return next;
      });
    }
    for (const [place, key] of rows) {
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      (place === "client" ? getLocalWebTarget(key) : getWebTarget(key))
        .then((scheme) => {
          if (!scheme || !asked.current.has(key)) return;
          setSchemes((now) => ({ ...now, [key]: scheme }));
        })
        .catch(() => {});
    }
  }, [wanted]);

  return schemes;
}
