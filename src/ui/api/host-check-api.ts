import axios, { type AxiosInstance } from "axios";
import { sshHostApi } from "@/api/client";
import {
  resolveConnectionOrigin,
  type ConnectionOrigin,
} from "@/api/connection-origin";
import { getRemoteCoreApi, resolveRemoteHostId } from "@/api/remote-server-api";
import { isElectron } from "@/lib/electron";
import type { CheckPart, CheckRun } from "../../types/host-check";

/** Where a check runs, which is where that host connects from. */
export interface CheckPlace {
  origin: ConnectionOrigin;
  api: AxiosInstance;
  url: string;
}

export type CheckProblem = "notOnServer" | "oldServer" | "tooMany" | "failed";

export class CheckError extends Error {
  constructor(
    readonly problem: CheckProblem,
    /** Why a connect policy said no, in its own words. */
    readonly reason?: string,
  ) {
    super(problem);
  }
}

export async function findCheckPlace(host: {
  id: string | number;
  syncId?: string | null;
  connectionOrigin?: ConnectionOrigin | null;
}): Promise<CheckPlace> {
  const origin = await resolveConnectionOrigin(host);
  if (!isElectron() || origin === "local") {
    return { origin, api: sshHostApi, url: `/db/host/${host.id}/check` };
  }
  const id = await resolveRemoteHostId(host.syncId);
  if (id === null) throw new CheckError("notOnServer");
  return {
    origin,
    api: getRemoteCoreApi(),
    url: `/host/db/host/${id}/check`,
  };
}

function toCheckError(error: unknown, origin: ConnectionOrigin): CheckError {
  const response = axios.isAxiosError(error) ? error.response : undefined;
  if (response?.status === 429) return new CheckError("tooMany");
  const said = (response?.data as { error?: unknown } | undefined)?.error;
  // A server without the route answers 404 too, but not with this text.
  if (
    origin === "remote" &&
    response?.status === 404 &&
    said !== "Host not found"
  ) {
    return new CheckError("oldServer");
  }
  return new CheckError(
    "failed",
    response?.status === 403 && typeof said === "string" ? said : undefined,
  );
}

export async function startCheck(
  { api, url, origin }: CheckPlace,
  part: CheckPart,
): Promise<CheckRun> {
  try {
    return (await api.post(url, { part })).data;
  } catch (error) {
    throw toCheckError(error, origin);
  }
}

export async function readCheck(
  { api, url }: CheckPlace,
  run: string,
): Promise<CheckRun> {
  return (await api.get(url, { params: { run } })).data;
}

export async function stopCheck(
  { api, url }: CheckPlace,
  run: string,
): Promise<void> {
  await api.delete(url, { params: { run } });
}
