import { useEffect, useRef, useSyncExternalStore } from "react";
import { useDataSlotValues } from "@/components/data-view/data-slot-values";
import {
  getWatches,
  subscribeWatches,
  type DataWatch,
} from "@/plugin-host/frames/data-watches";

function WatchRunner({ watch }: { watch: DataWatch }) {
  const { reporters, shown } = useDataSlotValues(
    watch.slotId,
    watch.rowKey,
    watch.context,
  );
  const sent = useRef<string | null>(null);
  const json = JSON.stringify(shown);
  useEffect(() => {
    if (sent.current === json) return;
    sent.current = json;
    watch.last = shown;
    watch.send(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shown is read through json
  }, [json, watch]);
  return <>{reporters}</>;
}

/** Runs the hooks for every watched row. Mounted once, beside FrameStateSync. */
export function DataWatchHost() {
  const list = useSyncExternalStore(subscribeWatches, getWatches, getWatches);
  return (
    <>
      {list.map((watch) => (
        <WatchRunner key={watch.key} watch={watch} />
      ))}
    </>
  );
}
