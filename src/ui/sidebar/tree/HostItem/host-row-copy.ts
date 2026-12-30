import { toast } from "sonner";
import { getHostPassword } from "@/api/credentials-api";
import { passwordCopyProtocol } from "@/registry/host-protocols";
import type { Host } from "@/types/ui-types";
import { writeClipboardText } from "./host-row-format";

export async function copyHostPassword(
  host: Host,
  field: "password" | "sudoPassword",
  t: (key: string) => string,
): Promise<void> {
  try {
    const password = await getHostPassword(
      Number(host.id),
      field,
      field === "password" ? passwordCopyProtocol(host) : undefined,
    );
    if (!password) {
      toast.error(t("nav.failedToCopyPassword"));
      return;
    }
    await writeClipboardText(password, { secret: true });
    toast.success(t("nav.passwordCopied"));
  } catch {
    toast.error(t("nav.failedToCopyPassword"));
  }
}

export function copyRowText(value: string, t: (key: string) => string): void {
  writeClipboardText(value).then(
    () => toast.success(t("hosts.copiedToClipboard")),
    () => toast.error(t("common.copyFailed")),
  );
}
