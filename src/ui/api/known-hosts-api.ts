import { sshHostApi } from "@/api/client";
import type {
  ForgetResult,
  KnownHostImportPreview,
  KnownHostImportResult,
  KnownHostRow,
} from "@/types/known-hosts";

export async function getKnownHosts(): Promise<KnownHostRow[]> {
  return (await sshHostApi.get<KnownHostRow[]>("/known-hosts")).data;
}

export async function forgetKnownHosts(
  hostIds: number[],
): Promise<ForgetResult> {
  return (
    await sshHostApi.post<ForgetResult>("/known-hosts/forget", { hostIds })
  ).data;
}

export async function previewKnownHosts(
  content: string,
): Promise<KnownHostImportPreview> {
  return (
    await sshHostApi.post<KnownHostImportPreview>(
      "/known-hosts/import/preview",
      { content },
    )
  ).data;
}

export async function importKnownHosts(
  content: string,
  replace: number[],
): Promise<KnownHostImportResult> {
  return (
    await sshHostApi.post<KnownHostImportResult>("/known-hosts/import/apply", {
      content,
      replace,
    })
  ).data;
}

export async function exportKnownHostsFile(): Promise<{
  content: string;
  missing: number;
}> {
  return (await sshHostApi.get("/known-hosts/export")).data;
}
