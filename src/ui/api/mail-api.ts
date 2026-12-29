import { createPluginApi } from "@/api/plugin-transport";

/** Sends a mail with the saved settings. The error is the mail server's. */
export async function sendTestMail(
  to: string,
): Promise<{ success: boolean; error?: string }> {
  return (await createPluginApi("alerts").post("/mail/test", { to })).data;
}
