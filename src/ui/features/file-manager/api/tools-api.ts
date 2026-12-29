import type { AxiosRequestConfig } from "axios";
import { getFileManagerApiForSession } from "./client";

export interface TreeCounts {
  folders: number;
  files: number;
  links: number;
}

export interface TreeChangeRequest {
  path: string;
  recursive: boolean;
  items: "files" | "folders" | "both";
  mode?: string;
  smartExecute?: boolean;
  owner?: string;
  group?: string;
  /** How many items were counted, for the progress bar. */
  total?: number;
  /** The folder's name, typed again for a system folder. */
  confirmName?: string;
}

export interface TreeChangeResult {
  changed: number;
  failed: number;
  errors: string[];
  cancelled: boolean;
}

export type Algorithm = "sha256" | "sha1" | "md5";

async function post<T>(
  sessionId: string,
  route: string,
  body: object,
  config?: AxiosRequestConfig,
): Promise<T> {
  const res = await getFileManagerApiForSession(sessionId).post<T>(
    route,
    { sessionId, ...body },
    config,
  );
  return res.data;
}

export const countTree = (sessionId: string, path: string) =>
  post<TreeCounts>(sessionId, "/treeCount", { path }, { timeout: 0 });

export const changeTree = (sessionId: string, change: TreeChangeRequest) =>
  post<TreeChangeResult>(sessionId, "/changeTree", change, { timeout: 0 });

export const readLink = (sessionId: string, path: string) =>
  post<{ target: string; broken: boolean }>(sessionId, "/readLink", { path });

export const createLink = (
  sessionId: string,
  link: { folder: string; name: string; target: string; relative: boolean },
) => post<{ path: string; target: string }>(sessionId, "/createLink", link);

export const editLink = (
  sessionId: string,
  link: { path: string; target: string; relative: boolean },
) => post<{ path: string; target: string }>(sessionId, "/editLink", link);

export const getChecksum = (
  sessionId: string,
  path: string,
  algorithm: Algorithm,
  signal?: AbortSignal,
) =>
  post<{ checksum: string; algorithm: Algorithm; onHost: boolean }>(
    sessionId,
    "/checksum",
    { path, algorithm },
    { timeout: 0, signal },
  );

/** The server's code and reason for a refused request. */
export function refusalOf(error: unknown): { code?: string; reason?: string } {
  const data = (
    error as { response?: { data?: { code?: string; error?: string } } }
  ).response?.data;
  return { code: data?.code, reason: data?.error };
}
