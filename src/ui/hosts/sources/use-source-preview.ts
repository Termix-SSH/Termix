import { useRef, useState } from "react";
import { previewHostSource } from "@/api/host-sources-api";
import type { SourceListing } from "@/types/host-sources";
import { newMachines } from "./new-machines";

/** Reading a source's machines, and which of them are picked. */
export function useSourcePreview(onError: (error: unknown) => string) {
  const [listing, setListing] = useState<SourceListing | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState("");
  // Only the answer to the newest request counts.
  const reads = useRef(0);

  return {
    listing,
    picked,
    setPicked,
    reading,
    readError,
    read: async (request: Parameters<typeof previewHostSource>[0]) => {
      const mine = ++reads.current;
      setReading(true);
      setReadError("");
      try {
        const next = await previewHostSource(request);
        if (mine !== reads.current) return;
        setListing(next);
        setPicked(new Set(newMachines(next.machines).map(({ id }) => id)));
      } catch (error) {
        if (mine !== reads.current) return;
        setListing(null);
        setReadError(onError(error));
      } finally {
        if (mine === reads.current) setReading(false);
      }
    },
    /** What was found belongs to the old settings. */
    forget: () => {
      reads.current++;
      setReading(false);
      setListing(null);
      setReadError("");
    },
    /** Drops the answer still on its way. */
    stop: () => {
      reads.current = -1;
    },
  };
}
