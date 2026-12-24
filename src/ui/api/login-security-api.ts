import { createPluginApi } from "@/lib/plugin-transport";

export interface LoginRules {
  /** 0 when nobody is signed out for being idle. */
  idleTimeoutMinutes: number;
  connectFactor: "off" | "marked" | "all";
  newDeviceNotice: boolean;
}

/** The login rules every signed in person may know about. */
export async function getLoginRules(): Promise<LoginRules> {
  return (await createPluginApi("login-security").get("/policy")).data;
}

/** Tells the server about activity that makes no requests. */
export async function reportActivity(): Promise<void> {
  await createPluginApi("login-security").post("/activity");
}
