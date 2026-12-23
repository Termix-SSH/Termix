import axios from "axios";
import { sshHostApi } from "@/main-axios";
import type {
  ScanAddResult,
  ScanError,
  ScanInfo,
  ScanRun,
} from "../../types/host-scan";

// FIND ON NETWORK
// ============================================================================

export async function getScanInfo(): Promise<ScanInfo> {
  return (await sshHostApi.get("/scan")).data;
}

export async function startScan(input: {
  range: string;
  ports: number[];
  viaHostId: number | null;
}): Promise<ScanRun> {
  return (await sshHostApi.post("/scan", input)).data.run;
}

export async function stopScan(): Promise<void> {
  await sshHostApi.post("/scan/stop");
}

export async function addScannedHosts(input: {
  addresses: string[];
  folder: string;
  tags: string[];
  credentialId: number | null;
  username: string;
}): Promise<ScanAddResult> {
  return (await sshHostApi.post("/scan/add", input)).data;
}

export async function getScanSettings(): Promise<{ allowPublic: boolean }> {
  return (await sshHostApi.get("/scan/settings")).data;
}

export async function setScanSettings(
  allowPublic: boolean,
): Promise<{ allowPublic: boolean }> {
  return (await sshHostApi.put("/scan/settings", { allowPublic })).data;
}

export function scanErrorCode(error: unknown): ScanError | null {
  const data = axios.isAxiosError(error)
    ? (error.response?.data as { code?: ScanError } | undefined)
    : undefined;
  return data?.code ?? null;
}
