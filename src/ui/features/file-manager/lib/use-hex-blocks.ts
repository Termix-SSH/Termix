import { useCallback, useEffect, useRef, useState } from "react";
import { getFileManagerApiForSession } from "../api/client";
import { fromBase64 } from "./hex";

export const BLOCK_SIZE = 64 * 1024;
const KEPT_BLOCKS = 64;

export interface HexFailure {
  sudo: boolean;
  reason?: string;
}

export async function readRange(
  sessionId: string,
  path: string,
  offset: number,
  length: number,
  signal?: AbortSignal,
): Promise<{ size: number; data: Uint8Array }> {
  const res = await getFileManagerApiForSession(sessionId).get<{
    size: number;
    data: string;
  }>("/readRange", {
    params: { sessionId, path, offset, length },
    signal,
  });
  return { size: res.data.size, data: fromBase64(res.data.data) };
}

/** The parts of the file on screen, read as they are needed and kept a while. */
export function useHexBlocks(sessionId: string, path: string) {
  const blocks = useRef(new Map<number, Uint8Array>());
  const loading = useRef(new Set<number>());
  const generation = useRef(0);
  const [size, setSize] = useState<number | null>(null);
  const [failure, setFailure] = useState<HexFailure | null>(null);
  const [version, setVersion] = useState(0);

  const load = useCallback(
    async (index: number) => {
      if (blocks.current.has(index) || loading.current.has(index)) return;
      const mine = generation.current;
      loading.current.add(index);
      try {
        const read = await readRange(
          sessionId,
          path,
          index * BLOCK_SIZE,
          BLOCK_SIZE,
        );
        if (mine !== generation.current) return;
        blocks.current.set(index, read.data);
        if (blocks.current.size > KEPT_BLOCKS) {
          blocks.current.delete(blocks.current.keys().next().value!);
        }
        setSize(read.size);
        setFailure(null);
        setVersion((value) => value + 1);
      } catch (error) {
        if (mine !== generation.current) return;
        const data = (
          error as {
            response?: { data?: { needsSudo?: boolean; error?: string } };
          }
        ).response?.data;
        setFailure({ sudo: data?.needsSudo === true, reason: data?.error });
      } finally {
        if (mine === generation.current) loading.current.delete(index);
      }
    },
    [sessionId, path],
  );

  const reload = useCallback(() => {
    generation.current += 1;
    blocks.current.clear();
    loading.current.clear();
    setFailure(null);
    setVersion((value) => value + 1);
    void load(0);
  }, [load]);

  useEffect(() => {
    reload();
    return () => {
      generation.current += 1;
    };
  }, [reload]);

  /** The byte at an offset, or undefined while it is on its way. */
  const byteAt = (offset: number) =>
    blocks.current.get(Math.floor(offset / BLOCK_SIZE))?.[offset % BLOCK_SIZE];

  return { size, failure, version, load, reload, byteAt };
}
